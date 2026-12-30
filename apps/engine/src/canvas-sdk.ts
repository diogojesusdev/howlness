import type { RepoArtifact } from '@howlness/protocol';

/**
 * Injected into HTML artifacts served from `/preview/artifacts/...` so every HTML
 * canvas has `window.howlness` (and `window.HowlnessCanvas`) ready before its own
 * scripts run. Communicates with the parent `ArtifactViewer` frame over `postMessage`
 * inside the existing opaque-origin CSP sandbox.
 */

export interface CanvasMeta {
  scopeId: string;
  id: string;
  title: string;
  sessionId: string | null;
}

export function buildCanvasSdkScript(meta?: CanvasMeta): string {
  const initial = meta
    ? JSON.stringify({
        scopeId: meta.scopeId,
        scopeLabel: '',
        artifactId: meta.id,
        artifactTitle: meta.title,
        sessionId: meta.sessionId,
        sessionTitle: null,
        sessionState: null,
        session: null,
        sessions: [],
        artifacts: [],
      })
    : 'null';

  return `(function () {
  if (window.howlness && window.howlness.__canvas) return;
  var seq = 0;
  var pending = new Map();
  var listeners = new Map();
  var sockets = new Set();
  var readyResolved = false;
  var readyCallbacks = [];
  var context = ${initial} || {
    scopeId: '',
    scopeLabel: '',
    artifactId: '',
    artifactTitle: '',
    sessionId: null,
    sessionTitle: null,
    sessionState: null,
    session: null,
    sessions: [],
    artifacts: []
  };

  function emit(type, payload) {
    var set = listeners.get(type);
    if (set) {
      set.forEach(function (fn) {
        try { fn(payload); } catch (err) { console.error('[howlness canvas]', err); }
      });
    }
  }

  function resolveReady() {
    if (readyResolved) return;
    readyResolved = true;
    var list = readyCallbacks.splice(0);
    for (var i = 0; i < list.length; i++) {
      try { list[i](context); } catch (_) {}
    }
  }

  function post(action, params) {
    return new Promise(function (resolve, reject) {
      if (!window.parent || window.parent === window) {
        reject(new Error('Howlness canvas host is not connected'));
        return;
      }
      var id = ++seq;
      var timer = setTimeout(function () {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error('Howlness canvas request timed out: ' + action));
      }, 30000);
      pending.set(id, { resolve: resolve, reject: reject, timer: timer });
      window.parent.postMessage({ __howlness: 'canvas', id: id, action: action, params: params || {} }, '*');
    });
  }

  window.addEventListener('message', function (ev) {
    var data = ev && ev.data;
    if (!data || data.__howlness !== 'host') return;
    if (data.type === 'response') {
      var entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      clearTimeout(entry.timer);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(data.error || 'Canvas request failed'));
      return;
    }
    if (data.type === 'context' && data.context) {
      var prevSessionId = context.sessionId;
      context = Object.assign({}, context, data.context);
      howlness.context = context;
      resolveReady();
      emit('context', context);
      if (context.sessionId !== prevSessionId) emit('session.changed', context.session);
      return;
    }
    if (data.type === 'event' && data.event) {
      var evt = data.event;
      emit('*', evt);
      emit('event', evt);
      if (evt.type) emit(evt.type, evt);
      var raw = JSON.stringify(evt);
      sockets.forEach(function (ws) {
        ws._dispatchMessage(raw, evt);
      });
    }
  });

  function on(type, handler) {
    if (typeof handler !== 'function') return function () {};
    var key = String(type || '*');
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(handler);
    return function () { off(key, handler); };
  }

  function off(type, handler) {
    var set = listeners.get(String(type || '*'));
    if (set) set.delete(handler);
  }

  function createLiveSocket() {
    var msgListeners = new Set();
    var openListeners = new Set();
    var closeListeners = new Set();
    var ws = {
      CONNECTING: 0,
      OPEN: 1,
      CLOSING: 2,
      CLOSED: 3,
      readyState: 1,
      onopen: null,
      onmessage: null,
      onerror: null,
      onclose: null,
      addEventListener: function (type, fn) {
        if (typeof fn !== 'function') return;
        if (type === 'message') msgListeners.add(fn);
        else if (type === 'open') openListeners.add(fn);
        else if (type === 'close') closeListeners.add(fn);
      },
      removeEventListener: function (type, fn) {
        if (type === 'message') msgListeners.delete(fn);
        else if (type === 'open') openListeners.delete(fn);
        else if (type === 'close') closeListeners.delete(fn);
      },
      send: function (payload) {
        if (ws.readyState !== 1) throw new Error('Canvas WebSocket is closed');
        var parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
        var action = parsed && (parsed.action || parsed.type) || 'sendPrompt';
        var params = parsed && (parsed.params || parsed);
        post(action, params).catch(function (err) {
          if (typeof ws.onerror === 'function') ws.onerror({ type: 'error', error: err });
        });
      },
      close: function () {
        if (ws.readyState === 3) return;
        ws.readyState = 3;
        sockets.delete(ws);
        var evt = { type: 'close', code: 1000, reason: 'closed', wasClean: true };
        if (typeof ws.onclose === 'function') ws.onclose(evt);
        closeListeners.forEach(function (fn) { try { fn(evt); } catch (_) {} });
      },
      _dispatchMessage: function (raw, parsed) {
        if (ws.readyState !== 1) return;
        var evt = { type: 'message', data: raw, event: parsed };
        if (typeof ws.onmessage === 'function') {
          try { ws.onmessage(evt); } catch (err) { console.error('[howlness canvas ws]', err); }
        }
        msgListeners.forEach(function (fn) {
          try { fn(evt); } catch (err) { console.error('[howlness canvas ws]', err); }
        });
      }
    };
    sockets.add(ws);
    setTimeout(function () {
      if (ws.readyState !== 1) return;
      var evt = { type: 'open' };
      if (typeof ws.onopen === 'function') ws.onopen(evt);
      openListeners.forEach(function (fn) { try { fn(evt); } catch (_) {} });
    }, 0);
    return ws;
  }

  var howlness = {
    __canvas: true,
    version: '1.0',
    context: context,
    ready: function () {
      if (readyResolved) return Promise.resolve(context);
      return new Promise(function (resolve) { readyCallbacks.push(resolve); });
    },
    call: post,
    getWorkspace: function () { return post('getContext', {}); },
    getScope: function () { return post('getContext', {}); },
    getSession: function (sessionId) {
      var opts = typeof sessionId === 'string' ? { sessionId: sessionId } : (sessionId || {});
      return post('getSession', opts);
    },
    getHistory: function (sessionId, opts) {
      var params = typeof sessionId === 'string' ? Object.assign({ sessionId: sessionId }, opts || {}) : (sessionId || {});
      return post('getSession', params).then(function (res) {
        var list = Array.isArray(res && res.timeline) ? res.timeline.slice() : [];
        if (res && typeof res === 'object') {
          list.session = res.session || null;
          list.messages = res.messages || [];
          list.plan = res.plan || null;
          list.queued = res.queued || null;
        }
        return list;
      });
    },
    listSessions: function (opts) {
      return post('listSessions', opts || {});
    },
    sendPrompt: function (text, opts) {
      var params = typeof text === 'object' && text !== null ? text : Object.assign({ text: String(text || '') }, opts || {});
      return post('sendPrompt', params);
    },
    prompt: function (text, opts) {
      return howlness.sendPrompt(text, opts);
    },
    queuePrompt: function (text, sessionId) {
      return howlness.sendPrompt(text, { sessionId: sessionId, mode: 'queue' });
    },
    steerPrompt: function (text, sessionId) {
      return howlness.sendPrompt(text, { sessionId: sessionId, mode: 'steer' });
    },
    sendState: function (stateData, promptText, opts) {
      return post('sendState', Object.assign({ data: stateData, prompt: promptText }, opts || {}));
    },
    startSession: function (opts) {
      var params = typeof opts === 'string' ? { prompt: opts } : (opts || {});
      return post('startSession', params);
    },
    openSession: function (sessionId) {
      return post('openSession', { sessionId: sessionId });
    },
    stopSession: function (sessionId) {
      return post('stopSession', { sessionId: sessionId });
    },
    fillComposer: function (text, opts) {
      return post('fillComposer', Object.assign({ text: String(text || '') }, opts || {}));
    },
    addQuote: function (text) {
      return post('addQuote', { text: String(text || '') });
    },
    listArtifacts: function () {
      return post('listArtifacts', {});
    },
    readArtifact: function (id) {
      return post('readArtifact', { id: id });
    },
    saveArtifact: function (content, opts) {
      return post('saveArtifact', Object.assign({ content: String(content ?? '') }, opts || {}));
    },
    openArtifact: function (id, opts) {
      return post('openArtifact', Object.assign({ id: id }, opts || {}));
    },
    navigate: function (target) {
      var params = typeof target === 'string' ? { view: target } : (target || {});
      return post('navigate', params);
    },
    toast: function (message, kind) {
      return post('toast', { message: String(message || ''), kind: kind || 'info' });
    },
    api: function (path, opts) {
      return post('api', Object.assign({ path: path }, opts || {}));
    },
    on: on,
    off: off,
    ws: createLiveSocket,
    connect: createLiveSocket
  };

  window.howlness = howlness;
  window.HowlnessCanvas = howlness;

  document.addEventListener('click', function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('[data-howl-prompt],[data-howl-quote],[data-howl-open-session],[data-howl-fill]') : null;
    if (!target) return;
    if (target.hasAttribute('data-howl-prompt')) {
      ev.preventDefault();
      var promptText = target.getAttribute('data-howl-prompt') || '';
      var mode = target.getAttribute('data-howl-mode') || 'queue';
      var sess = target.getAttribute('data-howl-session') || undefined;
      if (promptText) howlness.sendPrompt(promptText, { mode: mode, sessionId: sess });
      return;
    }
    if (target.hasAttribute('data-howl-quote')) {
      ev.preventDefault();
      var quoteText = target.getAttribute('data-howl-quote') || '';
      if (quoteText) howlness.addQuote(quoteText);
      return;
    }
    if (target.hasAttribute('data-howl-open-session')) {
      ev.preventDefault();
      var openSess = target.getAttribute('data-howl-open-session') || '';
      if (openSess) howlness.openSession(openSess);
      return;
    }
    if (target.hasAttribute('data-howl-fill')) {
      ev.preventDefault();
      var fillText = target.getAttribute('data-howl-fill') || '';
      if (fillText) howlness.fillComposer(fillText);
    }
  });

  // A selection in the canvas offers Quote like any other text (ADR-0091); the viewer draws the bar, so it is told where.
  var selectionTimer = null;
  document.addEventListener('selectionchange', function () {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(function () {
      var picked = window.getSelection();
      var text = picked && picked.rangeCount ? String(picked).trim() : '';
      var rect = text ? picked.getRangeAt(0).getBoundingClientRect() : null;
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __howlness: 'selection', text: text, x: rect ? rect.left + rect.width / 2 : 0, y: rect ? rect.top : 0 }, '*');
      }
    }, 120);
  });

  if (window.parent && window.parent !== window) {
    post('init', {}).then(function (ctx) {
      if (ctx && typeof ctx === 'object') {
        context = Object.assign({}, context, ctx);
        howlness.context = context;
      }
      resolveReady();
    }).catch(function () {
      resolveReady();
    });
    setTimeout(resolveReady, 300);
  } else {
    resolveReady();
  }
})();`;
}

/**
 * Injects the `window.howlness` canvas SDK script into an HTML artifact buffer
 * right after `<head>` (or at the start of the document) so page scripts can call
 * `window.howlness` immediately.
 */
export function injectCanvasSdk(data: Buffer, artifact: Pick<RepoArtifact, 'scopeId' | 'id' | 'title' | 'sessionId'>): Buffer {
  const html = data.toString('utf8');
  if (html.includes('data-howlness-canvas="1"')) return data;
  const tag = `<script data-howlness-canvas="1">${buildCanvasSdkScript({
    scopeId: artifact.scopeId,
    id: artifact.id,
    title: artifact.title,
    sessionId: artifact.sessionId,
  })}</script>`;

  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return Buffer.from(`${html.slice(0, idx)}${tag}${html.slice(idx)}`, 'utf8');
  }
  const htmlMatch = /<html(?:\s[^>]*)?>/i.exec(html);
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    return Buffer.from(`${html.slice(0, idx)}${tag}${html.slice(idx)}`, 'utf8');
  }
  return Buffer.from(`${tag}${html}`, 'utf8');
}
