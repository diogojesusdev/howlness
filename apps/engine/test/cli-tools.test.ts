import { describe, expect, it } from 'vitest';
import type { CliToolSetting } from '@howlness/protocol';
import { cleanIdentityList, cliInvocations, cliToolDenial, cliToolMode, cliToolPatch, resolveAllowedIdentities } from '../src/cli-tools.js';

/** The access of the one tool call in a command. */
const one = (command: string) => {
  const calls = cliInvocations(command);
  expect(calls, command).toHaveLength(1);
  return calls[0]!.access;
};
const readOnly: Record<string, CliToolSetting> = { kubectl: { mode: 'read-only' }, aws: { mode: 'read-only' }, gh: { mode: 'read-only' }, git: { mode: 'read-only' } };
const denial = (command: string, settings = readOnly) => cliToolDenial('bash', { command }, settings);

describe('kubectl', () => {
  it.each([
    'kubectl get pods',
    'kubectl get pods -n prod -o wide',
    'kubectl --context prod -n kube-system get deploy/coredns -o yaml',
    'kubectl describe node worker-1',
    'kubectl logs -f web-0 -c app --tail 100',
    'kubectl top pods -A',
    'kubectl explain deployment.spec',
    'kubectl api-resources',
    'kubectl config view',
    'kubectl config current-context',
    'kubectl config get-contexts -o name',
    'kubectl auth can-i delete pods',
    'kubectl rollout status deploy/web',
    'kubectl get secrets',
    'kubectl get secret db -o name',
    'kubectl describe secret db',
    'kubectl.exe get ns',
    '/usr/local/bin/kubectl get pods',
    'C:\\Tools\\kubectl.exe get pods',
    'kubectl get pods -o jsonpath=\'{.items[*].metadata.name}\' | xargs -n1 echo',
  ])('reads: %s', (command) => expect(one(command)).toBe('read'));

  it.each([
    'kubectl apply -f deploy.yaml',
    'kubectl delete pod web-0',
    'kubectl delete -n prod pod web',
    'kubectl exec -it web-0 -- sh',
    'kubectl edit deploy web',
    'kubectl scale deploy web --replicas=0',
    'kubectl rollout restart deploy/web',
    'kubectl patch deploy web -p {}',
    'kubectl cp web-0:/etc/passwd ./passwd',
    'kubectl port-forward svc/db 5432',
    'kubectl run tmp --image=busybox',
    'kubectl drain node-1',
    'kubectl config use-context prod',
    'kubectl config set-context x',
    'kubectl auth reconcile -f r.yaml',
    'kubectl krew install foo',
    'kubectl',
  ])('changes something: %s', (command) => expect(one(command)).toBe('write'));

  it.each([
    'kubectl get secret db -o yaml',
    'kubectl get secrets -n prod -o json',
    'kubectl get secret/db -o jsonpath={.data}',
    'kubectl config view --raw',
    'kubectl get --raw /api/v1/namespaces/x/secrets',
  ])('reads secret values: %s', (command) => expect(one(command)).toBe('secret'));
});

describe('aws', () => {
  it.each([
    'aws ec2 describe-instances --region eu-west-1 --query "Reservations[].Instances[].InstanceId"',
    'aws s3 ls s3://bucket/prefix --recursive',
    'aws s3api list-objects-v2 --bucket b',
    'aws s3api head-object --bucket b --key k',
    'aws sts get-caller-identity',
    'aws --profile prod iam list-roles',
    'aws logs tail /aws/lambda/x --follow',
    'aws logs filter-log-events --log-group-name g',
    'aws cloudformation describe-stacks',
    'aws lambda get-function --function-name f',
    'aws dynamodb scan --table-name t',
    'aws dynamodb query --table-name t',
    'aws configure list-profiles',
    'aws sso list-accounts --access-token x',
    'aws ssm get-parameter --name /a/b',
    'aws eks describe-cluster --name c',
    'aws ec2 wait instance-running --instance-ids i-1',
    'aws s3 help',
    'aws --version',
  ])('reads: %s', (command) => expect(one(command)).toBe('read'));

  it.each([
    'aws s3 rm s3://b/k',
    'aws s3 cp a s3://b/a',
    'aws s3 sync . s3://b',
    'aws s3 mb s3://new',
    'aws ec2 terminate-instances --instance-ids i-1',
    'aws ec2 run-instances --image-id x',
    'aws lambda invoke --function-name f out.json',
    'aws iam create-user --user-name u',
    'aws configure set region eu',
    'aws sso login --profile p',
    'aws sts assume-role --role-arn r --role-session-name s',
    'aws ssm start-session --target i-1',
    'aws cloudformation delete-stack --stack-name s',
    'aws logs start-query --log-group-name g',
    'aws s3api put-object --bucket b --key k',
    'aws',
    'aws ec2',
  ])('changes something: %s', (command) => expect(one(command)).not.toBe('read'));

  it.each([
    'aws secretsmanager get-secret-value --secret-id s',
    'aws ssm get-parameter --name /a --with-decryption',
    'aws ssm get-parameters-by-path --path /a --with-decryption',
    'aws kms decrypt --ciphertext-blob x',
    'aws ecr get-login-password',
    'aws sts get-session-token',
  ])('reads secrets: %s', (command) => expect(one(command)).toBe('secret'));
});

describe('gh', () => {
  it.each([
    'gh pr view 12',
    'gh pr list --state open --json number,title --jq ".[].title"',
    'gh pr diff 12',
    'gh pr checks 12',
    'gh pr status',
    'gh issue view 4 --comments',
    'gh issue list -L 5',
    'gh run list --limit 3',
    'gh run view 123 --log-failed',
    'gh run watch 123',
    'gh repo view owner/name',
    'gh release list',
    'gh workflow list',
    'gh search issues foo',
    'gh status',
    'gh auth status',
    'gh api repos/o/r/pulls',
    'gh api -X GET repos/o/r/issues -f state=open',
    'gh api graphql -f query=\'{ viewer { login } }\'',
    'gh secret list',
    'gh --version',
  ])('reads: %s', (command) => expect(one(command)).toBe('read'));

  it.each([
    'gh pr create --title t --body b',
    'gh pr merge 12',
    'gh pr comment 12 -b hi',
    'gh pr checkout 12',
    'gh issue close 4',
    'gh issue create',
    'gh run rerun 123',
    'gh workflow run ci.yml',
    'gh release create v1',
    'gh repo clone o/r',
    'gh repo delete o/r --yes',
    'gh secret set X',
    'gh api -X POST repos/o/r/issues',
    'gh api repos/o/r/issues -f title=x',
    'gh api repos/o/r/issues --input body.json',
    'gh api -X DELETE repos/o/r/git/refs/heads/x',
    'gh api graphql -f query=\'mutation { addStar(input:{starrableId:"x"}) { clientMutationId } }\'',
    'gh auth login',
    'gh auth switch',
    'gh copilot suggest foo',
    'gh',
  ])('changes something: %s', (command) => expect(one(command)).toBe('write'));

  it.each(['gh auth token', 'gh auth status --show-token'])('reads secrets: %s', (command) => expect(one(command)).toBe('secret'));
});

describe('git', () => {
  it.each([
    'git status',
    'git status --short --branch',
    'git log --oneline -n 5',
    'git -C ../other log -3',
    'git diff HEAD~1 -- src',
    'git show abc123',
    'git branch',
    'git branch -a',
    'git branch --show-current',
    'git branch --list "feat/*"',
    'git branch --merged main',
    'git tag',
    'git tag -l "v*"',
    'git remote -v',
    'git remote get-url origin',
    'git config --get user.name',
    'git config --list',
    'git stash list',
    'git rev-parse HEAD',
    'git ls-files',
    'git blame -L 1,5 f',
    'git -c color.ui=never log',
    'git worktree list',
    'git reflog',
  ])('reads: %s', (command) => expect(one(command)).toBe('read'));

  it.each([
    'git commit -m x',
    'git add .',
    'git push origin main',
    'git pull',
    'git fetch',
    'git checkout -b x',
    'git switch x',
    'git reset --hard',
    'git rebase main',
    'git merge x',
    'git branch newbranch',
    'git branch -D old',
    'git branch -m a b',
    'git tag v1',
    'git tag -d v1',
    'git remote add o url',
    'git config user.name x',
    'git stash',
    'git stash pop',
    'git clean -fd',
    'git diff --output=out.patch',
    'git -c core.pager=evil log',
    'git -c alias.x=!rm x',
    'git submodule update',
    'git clone url',
    'git',
  ])('changes something: %s', (command) => expect(one(command)).toBe('write'));
});

describe('shell structure', () => {
  it('finds every tool in a chain, a pipe and a list', () => {
    const calls = cliInvocations('kubectl get pods && kubectl delete pod web ; aws s3 ls | head');
    expect(calls.map((call) => `${call.tool}:${call.access}`)).toEqual(['kubectl:read', 'kubectl:write', 'aws:read']);
  });

  it('looks inside subshells, backticks and process substitution', () => {
    expect(denial('echo $(kubectl delete pod x)')).toContain('read-only');
    expect(denial('echo `kubectl delete pod x`')).toContain('read-only');
    expect(denial('diff <(kubectl get cm a -o yaml) <(kubectl delete pod x)')).toContain('read-only');
    expect(denial('echo "result: $(kubectl delete pod x)"')).toContain('read-only');
    expect(denial('(cd /tmp; kubectl apply -f x)')).toContain('read-only');
    expect(denial('{ kubectl apply -f x; }')).toContain('read-only');
  });

  it('looks inside shells and wrappers', () => {
    expect(denial('bash -c "kubectl delete pod x"')).toContain('read-only');
    expect(denial("sh -c 'aws s3 rm s3://b/k'")).toContain('read-only');
    expect(denial('powershell -Command "kubectl apply -f x"')).toContain('read-only');
    expect(denial('pwsh -c "& kubectl apply -f x"')).toContain('read-only');
    expect(denial('cmd /c kubectl delete pod x')).toContain('read-only');
    expect(denial('sudo kubectl delete pod x')).toContain('read-only');
    expect(denial('sudo -u deploy kubectl delete pod x')).toContain('read-only');
    expect(denial('env KUBECONFIG=/x kubectl delete pod x')).toContain('read-only');
    expect(denial('KUBECONFIG=/x kubectl delete pod x')).toContain('read-only');
    expect(denial('watch -n 2 kubectl delete pod x')).toContain('read-only');
    expect(denial('timeout 30 kubectl delete pod x')).toContain('read-only');
    expect(denial('kubectl get pods -o name | xargs -I{} kubectl delete {}')).toContain('read-only');
    expect(denial('time aws ec2 terminate-instances --instance-ids i-1')).toContain('read-only');
    expect(denial('eval "kubectl delete pod x"')).toContain('read-only');
    expect(denial('if true; then kubectl delete pod x; fi')).toContain('read-only');
    expect(denial('for p in a b; do kubectl delete pod $p; done')).toContain('read-only');
    expect(denial('kubectl apply -f - <<EOF\napiVersion: v1\nEOF')).toContain('read-only');
    expect(denial('./kubectl delete pod x')).toContain('read-only');
    expect(denial('C:\\bin\\kubectl.exe delete pod x')).toContain('read-only');
  });

  it('does not mistake a word in another command for a call', () => {
    expect(denial('echo kubectl delete pod')).toBeNull();
    expect(denial('grep -rn "kubectl apply" docs')).toBeNull();
    expect(denial('git commit -m "kubectl delete things"', { ...readOnly, git: { mode: 'read-write' } })).toBeNull();
    expect(denial('cat <<EOF > notes.md\nrun kubectl delete pod x\nEOF')).toBeNull();
    expect(denial('npm run kubectl-tests')).toBeNull();
    expect(denial("echo 'aws s3 rm everything'")).toBeNull();
  });

  it('allows reads in a mixed command and refuses it for the one change', () => {
    expect(denial('kubectl get pods -A | grep Crash | head')).toBeNull();
    expect(denial('kubectl get pods && kubectl delete pod x')).toContain('kubectl delete pod x');
  });

  it('follows a here-document only as far as its first line', () => {
    expect(denial('kubectl get cm x -o yaml <<EOF\nignored\nEOF')).toBeNull();
  });
});

describe('modes', () => {
  it('defaults: read-only for kubectl, aws and gh, read-write for git', () => {
    expect(cliToolMode(undefined, 'kubectl')).toBe('read-only');
    expect(cliToolMode(undefined, 'aws')).toBe('read-only');
    expect(cliToolMode(undefined, 'gh')).toBe('read-only');
    expect(cliToolMode(undefined, 'git')).toBe('read-write');
    expect(cliToolMode({ kubectl: { mode: 'nonsense' as never } }, 'kubectl')).toBe('read-only');
  });

  it('refuses a disabled tool for every command, reads included', () => {
    const settings = { kubectl: { mode: 'disabled' as const } };
    expect(denial('kubectl get pods', settings)).toContain('disabled');
    // It names both places a session's mode can come from, because Configure is no longer the only one.
    expect(denial('kubectl get pods', settings)).toContain('Capabilities → CLI tools');
    expect(denial('kubectl get pods', settings)).toContain('Workspace settings → Capabilities');
  });

  it('lets read-write through, for changes and secrets alike (the approval gate decides)', () => {
    const settings = { kubectl: { mode: 'read-write' as const }, aws: { mode: 'read-write' as const } };
    expect(denial('kubectl delete pod x', settings)).toBeNull();
    expect(denial('aws secretsmanager get-secret-value --secret-id s', settings)).toBeNull();
  });

  it('refuses secret reads in read-only and says why', () => {
    expect(denial('kubectl get secret db -o yaml')).toContain('secret values');
    expect(denial('aws secretsmanager get-secret-value --secret-id s')).toContain('secret values');
  });

  it('git defaults leave today\'s behaviour alone, and a read-only git refuses a commit', () => {
    expect(cliToolDenial('bash', { command: 'git commit -m x && git push' }, undefined)).toBeNull();
    expect(denial('git commit -m x')).toContain('read-only');
    expect(denial('git log -3')).toBeNull();
  });

  it('only judges shell tools with a command', () => {
    expect(cliToolDenial('read', { path: 'kubectl delete' }, readOnly)).toBeNull();
    expect(cliToolDenial('bash', {}, readOnly)).toBeNull();
    expect(cliToolDenial('powershell', { command: 'kubectl delete pod x' }, readOnly)).toContain('read-only');
  });
});

describe('which identities sessions may use', () => {
  const identities = ['octocat', 'work-bot', 'old-user'];

  it('starts with every identity when nothing was stored, so a new machine ticks them all', () => {
    expect(resolveAllowedIdentities(undefined, identities)).toEqual(identities);
    expect(resolveAllowedIdentities(null, identities)).toEqual(identities);
  });

  it('starts a context or profile list with only its default, so no other cluster or account is reached unticked', () => {
    expect(resolveAllowedIdentities(undefined, identities, 'work-bot')).toEqual(['work-bot']);
    expect(resolveAllowedIdentities(undefined, identities, null)).toEqual([]);
    expect(resolveAllowedIdentities('corrupt', identities, 'gone')).toEqual([]);
    expect(resolveAllowedIdentities(['octocat', 'old-user'], identities, 'work-bot')).toEqual(['octocat', 'old-user']);
  });

  it('keeps the stored subset, drops one the tool no longer has, and keeps none when the user unticked all', () => {
    expect(resolveAllowedIdentities(['work-bot'], identities)).toEqual(['work-bot']);
    expect(resolveAllowedIdentities(['work-bot', 'ghost'], identities)).toEqual(['work-bot']);
    expect(resolveAllowedIdentities([], identities)).toEqual([]);
    expect(resolveAllowedIdentities(['ghost'], identities)).toEqual([]);
  });

  it('reads a posted list as names: trimmed, de-duplicated, and only strings', () => {
    expect(cleanIdentityList([' work-bot ', 'work-bot', 'octocat', ''])).toEqual(['work-bot', 'octocat']);
    expect(cleanIdentityList('work-bot')).toBeNull();
    expect(cleanIdentityList([1, 2])).toBeNull();
    expect(resolveAllowedIdentities([1], identities)).toEqual(identities);
    expect(cleanIdentityList(Array.from({ length: 40 }, (_, i) => `user-${i}`))).toHaveLength(24);
  });
});

describe('the CLI tools route', () => {
  it('cleans mode, the active identity and the allowed list into one patch', () => {
    expect(cliToolPatch({ mode: 'read-only', selected: ' octocat ' })).toEqual({ patch: { mode: 'read-only', selected: 'octocat' } });
    expect(cliToolPatch({ selected: '' })).toEqual({ patch: { selected: null } });
    expect(cliToolPatch({ allowed: ['work-bot', 'work-bot', ' octocat'] })).toEqual({ patch: { allowed: ['work-bot', 'octocat'] } });
    expect(cliToolPatch({ allowed: [] })).toEqual({ patch: { allowed: [] } });
  });

  it('refuses an allowed list that is not a list of names, and a mode outside the three', () => {
    expect(cliToolPatch({ allowed: 'octocat' })).toEqual({ error: 'allowed must be a list of names.' });
    expect(cliToolPatch({ allowed: [1] })).toEqual({ error: 'allowed must be a list of names.' });
    expect(cliToolPatch({ mode: 'sometimes' })).toEqual({ error: 'mode must be disabled, read-only or read-write.' });
  });
});
