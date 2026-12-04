import { requestInfo } from './market.js';

export function observe(win, begin, accept, navigate) {
  let enabled = true;
  const restores = [];
  const listeners = new Map();
  const xhrRequests = new WeakMap();

  function patch(object, key, wrap) {
    const original = object[key];
    const replacement = wrap(original);
    object[key] = replacement;
    restores.push(() => {
      if (object[key] === replacement) object[key] = original;
    });
  }

  function capture(input, method) {
    if (!enabled) return null;
    const info = requestInfo(input, win.location.href, method);
    return info ? begin(info) : null;
  }

  function stop() {
    enabled = false;
    for (const restore of restores.reverse()) {
      try { restore(); } catch {}
    }
    for (const [xhr, done] of listeners) xhr.removeEventListener('loadend', done);
    listeners.clear();
  }

  try {
    patch(win, 'fetch', original => function (...args) {
      const promise = Reflect.apply(original, this, args);
      try {
        const [input, init] = args;
        const request = capture(typeof input === 'string' || input instanceof win.URL ? input : input?.url,
          init?.method ?? input?.method);
        if (request) {
          promise.then(response => {
            if (enabled && response.ok) return response.clone().json().then(body => {
              if (enabled) accept(request, body);
            });
          }).catch(() => {});
        }
      } catch {}
      return promise;
    });

    patch(win.XMLHttpRequest.prototype, 'open', original => function (...args) {
      const previous = listeners.get(this);
      if (previous) this.removeEventListener('loadend', previous);
      listeners.delete(this);
      xhrRequests.delete(this);
      const result = Reflect.apply(original, this, args);
      if (enabled) xhrRequests.set(this, { method: args[0], url: args[1] });
      return result;
    });

    patch(win.XMLHttpRequest.prototype, 'send', original => function (...args) {
      try {
        const info = xhrRequests.get(this);
        const request = info && capture(info.url, info.method);
        if (request) {
          const done = () => {
            listeners.delete(this);
            try {
              if (!enabled || this.status < 200 || this.status >= 300) return;
              if (this.responseType === 'json') accept(request, this.response);
              else if (['', 'text'].includes(this.responseType)) accept(request, JSON.parse(this.responseText));
            } catch {}
          };
          this.addEventListener('loadend', done, { once: true });
          listeners.set(this, done);
        }
      } catch {}
      try { return Reflect.apply(original, this, args); } catch (error) {
        const done = listeners.get(this);
        if (done) this.removeEventListener('loadend', done);
        listeners.delete(this);
        throw error;
      }
    });

    for (const method of ['pushState', 'replaceState']) {
      patch(win.history, method, original => function (...args) {
        const result = Reflect.apply(original, this, args);
        if (enabled) { try { navigate(); } catch {} }
        return result;
      });
    }
    win.addEventListener('popstate', navigate);
    restores.push(() => win.removeEventListener('popstate', navigate));
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
