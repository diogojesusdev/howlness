#!/usr/bin/env python3
"""Refresh the Pi's Howlness container from the configured Git remote."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

CONTAINER = "howlness-headless"
BACKUP = CONTAINER + "-rollback"
VOLUME = "howlness-headless-data"
IMAGE_PREFIX = "howlness-headless:git-"
REVISION = "org.opencontainers.image.revision"
PORT = 8787


def run(*args, capture=False, check=True):
    return subprocess.run(args, text=True, stdout=subprocess.PIPE if capture else None,
                          check=check)


def json_at(port, path):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/v1/{path}", timeout=3) as response:
        return json.load(response)


def wait_for_status(port):
    for _ in range(60):
        try:
            if isinstance(json_at(port, "status").get("protocol"), int):
                return
        except (OSError, ValueError):
            pass
        time.sleep(0.5)
    raise RuntimeError("The container did not serve a valid headless status.")


def inspect_container(name):
    result = subprocess.run(
        ("docker", "container", "inspect", name),
        text=True, capture_output=True, check=False,
    )
    if result.returncode:
        # Distinguish a missing installation from a Docker daemon error.
        run("docker", "info", "--format", "{{.ServerVersion}}", capture=True)
        return None
    return json.loads(result.stdout)[0]


def recover_container():
    current = inspect_container(CONTAINER)
    backup = inspect_container(BACKUP)
    if not backup:
        return current
    if current and current["State"]["Running"]:
        try:
            wait_for_status(PORT)
        except RuntimeError:
            pass
        else:
            run("docker", "rm", BACKUP, capture=True)
            return current
    if current:
        run("docker", "rm", "-f", CONTAINER, capture=True)
    run("docker", "rename", BACKUP, CONTAINER)
    if not backup["State"]["Running"]:
        run("docker", "start", CONTAINER, capture=True)
    wait_for_status(PORT)
    return inspect_container(CONTAINER)


def fetch_revision(root, repository, branch):
    mirror = root / "upstream.git"
    if not mirror.exists():
        run("git", "init", "--quiet", "--bare", str(mirror))
    git = ("git", "--git-dir", str(mirror))
    run(*git, "fetch", "--quiet", "--depth=1", "--no-tags", repository, branch)
    revision = run(*git, "rev-parse", "FETCH_HEAD", capture=True).stdout.strip()
    return git, revision


def build_image(git, revision, root):
    image = IMAGE_PREFIX + revision
    if run("docker", "image", "inspect", image, capture=True, check=False).returncode == 0:
        return image

    with tempfile.TemporaryDirectory(prefix="build-", dir=root) as build:
        # Only tracked files at the fetched commit go into the Docker context.
        archive = Path(build) / "source.tar"
        run(*git, "archive", "--format=tar", "--output", str(archive), revision)
        # Preserve Git modes so Docker's unprivileged user can read the archived source.
        run("tar", "--same-permissions", "-xf", str(archive), "-C", build)
        archive.unlink()
        if not (Path(build) / "Dockerfile.headless").is_file():
            raise RuntimeError("The remote branch does not contain Dockerfile.headless yet.")
        run("docker", "build", "--label", f"{REVISION}={revision}", "-f",
            str(Path(build) / "Dockerfile.headless"), "-t", image, build)
    return image


def check_image(image, provider_env):
    # The candidate gets a throwaway data directory and an ephemeral loopback port.
    candidate = run("docker", "run", "--rm", "-d", "--env-file", str(provider_env),
                    "-p", f"127.0.0.1::{PORT}", image, capture=True).stdout.strip()
    try:
        binding = run("docker", "port", candidate, f"{PORT}/tcp", capture=True).stdout.strip()
        wait_for_status(int(binding.rsplit(":", 1)[1]))
    finally:
        run("docker", "stop", candidate, capture=True, check=False)


def idle(current):
    if not current or not current["State"]["Running"]:
        return True
    sessions = json_at(PORT, "sessions")["sessions"]
    return all(session["state"] not in ("running", "needs") for session in sessions)


def switch_image(current, image, provider_env):
    if current:
        # Keep the old image, container configuration, and env available for rollback.
        run("docker", "rename", CONTAINER, BACKUP)
    try:
        if current and current["State"]["Running"]:
            run("docker", "stop", BACKUP, capture=True)
        run("docker", "run", "-d", "--name", CONTAINER, "--restart", "unless-stopped",
            "--env-file", str(provider_env), "-v", f"{VOLUME}:/data",
            "-p", f"127.0.0.1:{PORT}:{PORT}", image, capture=True)
        wait_for_status(PORT)
    except (OSError, RuntimeError, subprocess.CalledProcessError):
        run("docker", "rm", "-f", CONTAINER, capture=True, check=False)
        if current:
            run("docker", "rename", BACKUP, CONTAINER)
            if current["State"]["Running"]:
                run("docker", "start", CONTAINER, capture=True)
                wait_for_status(PORT)
        raise
    if current:
        run("docker", "rm", BACKUP, capture=True)
        previous = current["Config"]["Image"]
        if previous.startswith(IMAGE_PREFIX) and image.startswith(IMAGE_PREFIX) and previous != image:
            run("docker", "image", "rm", previous, capture=True, check=False)


def update(args):
    root = args.root.expanduser().resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    provider_env = root / "provider.env"
    if not provider_env.is_file():
        raise RuntimeError(f"Create the private provider environment file at {provider_env}.")

    with (root / "update.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("A Howlness update is already running.")
            return

        current = recover_container()
        if args.reload_credentials:
            if not current:
                raise RuntimeError("There is no installed container to reload.")
            image = current["Image"]
        else:
            git, revision = fetch_revision(root, args.repository, args.branch)
            running = (current["Config"]["Labels"] or {}).get(REVISION) if current else None
            if running == revision and current["State"]["Running"]:
                print(f"Howlness is current at {revision[:12]}.")
                return
            image = build_image(git, revision, root)

        if not idle(current):
            print("A Howlness session is active. The next update check will try again.")
            return
        check_image(image, provider_env)
        if not idle(current):
            print("A Howlness session started during verification. The next update check will try again.")
            return
        switch_image(current, image, provider_env)
        print(f"Howlness is running {image}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.home() / "howlness-headless")
    parser.add_argument("--repository", default="https://github.com/diogojesusdev/howlness.git")
    parser.add_argument("--branch", default="refs/heads/main")
    parser.add_argument("--reload-credentials", action="store_true",
                        help="Recreate the idle container with its installed image and current provider.env.")
    args = parser.parse_args()
    os.environ["GIT_TERMINAL_PROMPT"] = "0"
    try:
        update(args)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Howlness update failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
