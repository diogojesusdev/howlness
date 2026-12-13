import type { TerminalClientMessage, TerminalInfo, TerminalServerMessage } from '@howlness/protocol';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { api } from './api';
import { openExternal } from './shell';

/** Warm ANSI colours on the app's dark brown, readable against `--bg`. */
const ANSI = {
  black: '#2b2622', red: '#d0705a', green: '#9fb26a', yellow: '#d9a441', blue: '#7fa3b8', magenta: '#b48ead', cyan: '#7fb8ae', white: '#e3d9cc',
  brightBlack: '#7a7064', brightRed: '#e8876e', brightGreen: '#b8c97f', brightYellow: '#f0c46a', brightBlue: '#9cc0d4', brightMagenta: '#cfa5c8', brightCyan: '#9ad4c9', brightWhite: '#fff6ea',
};

function theme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ...ANSI,
    background: read('--bg', '#1f1b18'),
    foreground: read('--text', '#e3d9cc'),
    cursor: read('--primary', '#d9a441'),
    cursorAccent: read('--bg', '#1f1b18'),
    selectionBackground: 'rgba(217, 164, 65, 0.35)',
  };
}

function monoFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'Consolas, monospace';
}

function copyText(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

/** One terminal's xterm.js view and its WebSocket to the shell in the engine. `terminals.svelte.ts` keeps them. */
export class TerminalView {
  readonly id: string;
  readonly term: Terminal;
  readonly element: HTMLDivElement;
  /** The shell's exit code once it has exited; null while it runs. */
  exitCode = $state<number | null>(null);
  /** The title the shell set with an escape sequence, shown when the user has not named the terminal. */
  shellTitle = $state('');
  connected = $state(false);
  /** The shell has printed something. A shell that is still starting (a slow profile, a busy machine) shows a blank screen until it does. */
  hasOutput = $state(false);
  /** Output arrived while another terminal was showing. */
  unread = $state(false);
  visible = false;
  #fit = new FitAddon();
  #socket: WebSocket | null = null;
  #opened = false;
  #closed = false;
  #retry = 0;
  #everConnected = false;
  #started = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #onGone: (id: string) => void;
  #onRestart: (id: string) => void;

  constructor(info: TerminalInfo, hooks: { gone: (id: string) => void; restart: (id: string) => void }) {
    this.id = info.id;
    this.exitCode = info.exitCode;
    this.#onGone = hooks.gone;
    this.#onRestart = hooks.restart;
    this.element = document.createElement('div');
    this.element.className = 'hl-term-screen';
    this.term = new Terminal({
      allowProposedApi: false,
      cursorBlink: true,
      fontFamily: monoFont(),
      fontSize: 13,
      lineHeight: 1.15,
      scrollback: 5000,
      theme: theme(),
      // Windows shells run through ConPTY, which reflows itself; xterm must know so it does not reflow twice.
      windowsPty: navigator.userAgent.includes('Windows') ? { backend: 'conpty' } : undefined,
    });
    this.term.loadAddon(this.#fit);
    this.term.loadAddon(new WebLinksAddon((event, uri) => {
      event.preventDefault();
      void openExternal(uri);
    }));
    this.term.onData((data) => {
      // After the shell exited, Enter starts a new one in its place.
      if (this.exitCode !== null) {
        if (data === '\r') this.#onRestart(this.id);
        return;
      }
      this.#send({ type: 'input', data });
    });
    this.term.onResize(({ cols, rows }) => this.#send({ type: 'resize', cols, rows }));
    this.term.onTitleChange((title) => (this.shellTitle = title));
    this.term.attachCustomKeyEventHandler((event) => this.#key(event));
    this.element.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.#copyOrPaste();
    });
  }

  /** Shows the view inside `host` (the tab's screen area) and sizes it to fit. */
  mount(host: HTMLElement): void {
    if (this.element.parentElement !== host) host.appendChild(this.element);
    if (!this.#opened) {
      this.#opened = true;
      this.term.open(this.element);
    }
    this.visible = true;
    this.unread = false;
    this.fit();
    // Connect only once the screen has its real size: the engine replays output that a shell (ConPTY above all)
    // laid out with cursor moves for its own width, which garbles on a screen of another size.
    if (!this.#started) {
      this.#started = true;
      this.#connect();
    }
  }

  unmount(): void {
    this.visible = false;
    this.element.remove();
  }

  fit(): void {
    if (!this.#opened || !this.element.isConnected || this.element.clientWidth === 0) return;
    try {
      this.#fit.fit();
    } catch {
      // not laid out yet
    }
  }

  focus(): void {
    this.term.focus();
  }

  clear(): void {
    this.term.clear();
  }

  dispose(): void {
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#socket?.close();
    this.#socket = null;
    this.element.remove();
    this.term.dispose();
  }

  #connect(): void {
    if (this.#closed) return;
    const url = new URL(api.base);
    url.protocol = 'ws:';
    url.pathname = `/terminals/${encodeURIComponent(this.id)}`;
    url.searchParams.set('token', api.token);
    const socket = new WebSocket(url.toString());
    this.#socket = socket;
    socket.onopen = () => {
      // On a reconnect the engine replays its scrollback next; start from a clean screen so nothing shows twice.
      if (this.#everConnected) this.term.reset();
      this.#everConnected = true;
      this.connected = true;
      this.#retry = 0;
      const { cols, rows } = this.term;
      this.#send({ type: 'resize', cols, rows });
    };
    socket.onmessage = (event) => {
      let message: TerminalServerMessage;
      try {
        message = JSON.parse(String(event.data)) as TerminalServerMessage;
      } catch {
        return;
      }
      if (message.type === 'output') {
        this.term.write(message.data);
        this.hasOutput = true;
        if (!this.visible) this.unread = true;
      } else if (message.type === 'exit') {
        this.exitCode = message.code;
        this.term.write(`\r\n\x1b[90m[The shell exited with code ${message.code}. Press Enter to restart it, or close the terminal.]\x1b[0m\r\n`);
      } else if (message.type === 'reset') {
        this.exitCode = null;
        this.term.reset();
      }
    };
    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      this.connected = false;
      this.#socket = null;
      if (this.#closed) return;
      // 4404: the engine does not know this terminal (it restarted, or the terminal was closed elsewhere).
      if (event.code === 4404 || event.code === 1000) {
        this.#onGone(this.id);
        return;
      }
      const delay = Math.min(5000, 250 * 2 ** this.#retry++);
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#connect();
      }, delay);
    };
  }

  #send(message: TerminalClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** VS Code's keys on Windows: Ctrl+C copies when there is a selection, Ctrl+V and Ctrl+Shift+V paste. */
  #key(event: KeyboardEvent): boolean {
    if (event.type !== 'keydown') return true;
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'c' && (event.shiftKey || this.term.hasSelection())) {
      if (this.term.hasSelection()) {
        copyText(this.term.getSelection());
        if (!event.shiftKey) this.term.clearSelection();
      }
      event.preventDefault();
      return false;
    }
    // Leave the key to the browser: its paste event reaches xterm's textarea, which sends the text (bracketed).
    if (mod && key === 'v') return false;
    // The tab's own shortcut (new terminal) must reach the page, not the shell.
    if (event.ctrlKey && event.shiftKey && (event.code === 'Backquote' || key === '`')) return false;
    return true;
  }

  #copyOrPaste(): void {
    if (this.term.hasSelection()) {
      copyText(this.term.getSelection());
      this.term.clearSelection();
      return;
    }
    void navigator.clipboard?.readText().then((text) => {
      if (text) this.term.paste(text);
    }).catch(() => undefined);
    this.term.focus();
  }
}
