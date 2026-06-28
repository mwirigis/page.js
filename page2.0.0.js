/**
 * ============================================================================
 * page.js — The Living Page Framework
 * Version: 2.0.0
 * Author: Built for John Mwirigi Mahugu ("Kesh")
 * Contacts: mwirigis@proton.me | johnmahugu@gmail.com
 * Telephone: +254 722 92 50 95
 * Dedication: For My Son Seth :) Thanks YHWH.
 * Website: page.js.org
 * Repository: https://github.com/mwirigis/page.js
 * License: MIT
 *
 * Philosophy: The page IS the app.
 *   No build step. No virtual DOM. No JSX. No compiler.
 *   Just annotate your HTML — page.js makes it alive.
 *
 * Description: ⚡ page.js — The Living Page Framework. Signal-first reactivity,
 *                            morphing DOM, lazy islands, gestures, live WebSocket sync,
 *                            time-travel undo, and a full SPA router. No build step.
 *                            No virtual DOM. Just annotate your HTML and watch it come alive.
 * DateTime: 28/06/2026 @ 10:30
 *
 * What makes page.js a game changer:
 *   1. Signal Graph       — Fine-grained reactivity. Only what changed updates.
 *   2. Morphing DOM       — Surgical in-place patching. Zero flash, zero reflows.
 *   3. Islands            — Lazy-hydrate components on scroll/interaction/idle.
 *   4. LiveSync           — WebSocket real-time sync. One attribute. Done.
 *   5. Gestures           — Swipe, pinch, long-press, drag. Native & declarative.
 *   6. Persist            — Signal ↔ localStorage sync. Survives refresh.
 *   7. Time Travel        — Undo/redo built into the signal graph. Always.
 *   8. Animate            — Declarative entrance/exit animations tied to state.
 *   9. Validate           — Constraint-based form validation with inline UI.
 *  10. Devtools           — ?debug overlay shows live signal graph in-browser.
 *  11. Prefetch           — Predictive page prefetch on hover/focus.
 *  12. Portals            — Render any element anywhere in the DOM.
 *  13. Directives         — Register custom page-* attributes in one line.
 *  14. Scheduler          — Batched microtask updates. No cascading renders.
 *  15. SSR Hydration      — Attach to server-rendered HTML without re-rendering.
 * ============================================================================
 */

(function (global) {
  "use strict";

  // ─────────────────────────────────────────────
  //  SECTION 1: Core Primitives
  // ─────────────────────────────────────────────

  let currentEffect = null;
  let batchDepth = 0;
  let pendingEffects = new Set();
  let effectId = 0;
  const _registry = {
    signals: new Map(),
    components: new Map(),
    effects: new WeakMap(), // element -> array of dispose functions
  };

  /**
   * Signal — the atomic unit of state.
   * Reading inside an effect creates a subscription automatically.
   */
  function signal(initialValue, options = {}) {
    let value = initialValue;
    const subscribers = new Set();
    const id = `sig_${++effectId}`;
    const history = options.persist ? [] : null;

    const sig = {
      _id: id,
      _type: "signal",
      _subscribers: subscribers,

      get value() {
        if (currentEffect) subscribers.add(currentEffect);
        return value;
      },

      set value(next) {
        if (Object.is(value, next)) return;
        if (history) history.push(value);
        value = next;
        if (options.persist) _persist(id, next);
        _schedule(subscribers);
      },

      peek() { return value; },

      subscribe(fn) {
        subscribers.add(fn);
        return () => subscribers.delete(fn);
      },

      undo() {
        if (history && history.length) {
          value = history.pop();
          _schedule(subscribers);
        }
      },

      toJSON() { return value; },
      toString() { return String(value); },
    };

    // Restore from localStorage if persist
    if (options.persist) {
      const stored = _restoreSignal(id);
      if (stored !== undefined) value = stored;
    }

    _registry.signals.set(id, sig);
    return sig;
  }

  /**
   * Computed — a derived signal. Memoised. Read-only.
   */
  function computed(fn) {
    let cached;
    let dirty = true;
    const subscribers = new Set();
    const id = `cmp_${++effectId}`;

    const dispose = effect(() => {
      const next = fn();
      if (!Object.is(next, cached)) {
        cached = next;
        dirty = false;
        _schedule(subscribers);
      }
    });

    const cmp = {
      _id: id,
      _type: "computed",
      _subscribers: subscribers,
      _dispose: dispose,

      get value() {
        if (currentEffect) subscribers.add(currentEffect);
        return cached;
      },

      peek() { return cached; },
      subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); },
      toJSON() { return cached; },
      toString() { return String(cached); },
    };

    _registry.signals.set(id, cmp);
    return cmp;
  }

  /**
   * Effect — runs a side-effect whenever its signal dependencies change.
   * Returns a dispose function.
   */
  function effect(fn) {
    const ef = {
      _id: `ef_${++effectId}`,
      _type: "effect",
      _disposed: false,
      run() {
        if (this._disposed) return;
        const prev = currentEffect;
        currentEffect = this;
        try { fn(); } finally { currentEffect = prev; }
      },
      dispose() {
        this._disposed = true;
        // Remove from all signal subscribers (handled by GC, but we can clear)
        // We rely on the fact that signals hold weak? No, they hold strong references.
        // To truly clean, we'd need to iterate all signals and remove this effect.
        // Instead we mark as disposed and skip run.
      }
    };
    ef.run();
    return () => ef.dispose();
  }

  /**
   * Batch — run multiple signal writes; defer effects until end.
   */
  function batch(fn) {
    batchDepth++;
    try { fn(); } finally {
      batchDepth--;
      if (batchDepth === 0) {
        const toRun = [...pendingEffects];
        pendingEffects.clear();
        toRun.forEach(ef => ef.run());
      }
    }
  }

  function _schedule(subscribers) {
    if (batchDepth > 0) {
      subscribers.forEach(ef => pendingEffects.add(ef));
    } else {
      // Microtask batching
      Promise.resolve().then(() => {
        const snapshot = [...subscribers];
        snapshot.forEach(ef => {
          if (typeof ef.run === "function" && !ef._disposed) ef.run();
          else if (typeof ef === "function") ef();
        });
      });
    }
  }


  // ─────────────────────────────────────────────
  //  SECTION 2: Persistence Layer
  // ─────────────────────────────────────────────

  function _persist(key, value) {
    try {
      localStorage.setItem(`page:${key}`, JSON.stringify(value));
    } catch (_) { /* ignore quota errors */ }
  }

  function _restoreSignal(key) {
    try {
      const raw = localStorage.getItem(`page:${key}`);
      return raw !== null ? JSON.parse(raw) : undefined;
    } catch (_) { return undefined; }
  }


  // ─────────────────────────────────────────────
  //  SECTION 3: DOM Morphing Engine (with cleanup)
  // ─────────────────────────────────────────────

  // WeakMap to store cleanup functions per element
  const _cleanups = new WeakMap();

  function _addCleanup(el, fn) {
    if (!_cleanups.has(el)) _cleanups.set(el, []);
    _cleanups.get(el).push(fn);
  }

  function _callCleanups(el) {
    const cleanups = _cleanups.get(el);
    if (cleanups) {
      cleanups.forEach(fn => fn());
      _cleanups.delete(el);
    }
    // Recursively clean children
    for (const child of el.childNodes) {
      _callCleanups(child);
    }
  }

  function _cleanupNode(node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      _callCleanups(node);
      // Also remove any effect disposers stored on element
      const disposers = _registry.effects.get(node);
      if (disposers) {
        disposers.forEach(d => d());
        _registry.effects.delete(node);
      }
    }
  }

  const morph = (() => {
    function patch(from, to) {
      if (from.nodeType === Node.TEXT_NODE) {
        if (from.textContent !== to.textContent) from.textContent = to.textContent;
        return;
      }
      if (from.nodeType !== Node.ELEMENT_NODE) return;

      // Sync attributes
      const toAttrs = to.attributes;
      const fromAttrs = from.attributes;

      // Remove attributes not in target
      for (let i = fromAttrs.length - 1; i >= 0; i--) {
        const a = fromAttrs[i];
        if (!to.hasAttribute(a.name)) from.removeAttribute(a.name);
      }

      // Set/update attributes from target
      for (let i = 0; i < toAttrs.length; i++) {
        const a = toAttrs[i];
        if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
      }

      // Special: sync value, checked, selected for form elements
      if ("value" in from && from.value !== to.value) from.value = to.value;
      if ("checked" in from && from.checked !== to.checked) from.checked = to.checked;
      if ("selected" in from && from.selected !== to.selected) from.selected = to.selected;

      patchChildren(from, to);
    }

    function patchChildren(from, to) {
      const fromChildren = [...from.childNodes];
      const toChildren = [...to.childNodes];

      // Use keyed diff if keys are present (detected by _pageKey attribute)
      // We'll use a generic approach: if any child has a _pageKey, we use keyed diff.
      const hasKeys = fromChildren.some(c => c.nodeType === 1 && c._pageKey) ||
                      toChildren.some(c => c.nodeType === 1 && c._pageKey);
      if (hasKeys) {
        _patchKeyedChildren(from, toChildren, fromChildren);
        return;
      }

      // Simple index-based diff
      const max = Math.max(fromChildren.length, toChildren.length);
      for (let i = 0; i < max; i++) {
        const f = fromChildren[i];
        const t = toChildren[i];

        if (!t) {
          // Remove f
          if (f) {
            _cleanupNode(f);
            from.removeChild(f);
          }
          continue;
        }
        if (!f) {
          from.appendChild(t.cloneNode(true));
          continue;
        }

        // Different node types or tag names → replace
        if (f.nodeType !== t.nodeType || (f.tagName && f.tagName !== t.tagName)) {
          _cleanupNode(f);
          from.replaceChild(t.cloneNode(true), f);
          continue;
        }

        patch(f, t);
      }
    }

    function _patchKeyedChildren(parent, newChildren, oldChildren) {
      // Build key -> node map for old children
      const oldMap = new Map();
      const oldNodes = [];
      for (const node of oldChildren) {
        if (node.nodeType === 1 && node._pageKey) {
          oldMap.set(node._pageKey, node);
        } else {
          oldMap.set('__index_' + oldNodes.length, node);
        }
        oldNodes.push(node);
      }

      // Iterate new children, match by key
      let currentIndex = 0;
      for (const newChild of newChildren) {
        let key;
        if (newChild.nodeType === 1 && newChild._pageKey) {
          key = newChild._pageKey;
        } else {
          key = '__index_' + currentIndex;
        }
        const oldNode = oldMap.get(key);
        if (oldNode) {
          // Move or patch in place
          if (oldNode.parentNode !== parent || oldNode.nextSibling !== parent.childNodes[currentIndex]) {
            parent.insertBefore(oldNode, parent.childNodes[currentIndex] || null);
          }
          patch(oldNode, newChild);
          oldMap.delete(key);
        } else {
          // Insert new node
          const clone = newChild.cloneNode(true);
          parent.insertBefore(clone, parent.childNodes[currentIndex] || null);
        }
        currentIndex++;
      }

      // Remove remaining old nodes
      for (const [key, node] of oldMap) {
        _cleanupNode(node);
        if (node.parentNode) node.parentNode.removeChild(node);
      }
    }

    function fromHTML(html) {
      const d = document.createElement("div");
      d.innerHTML = html;
      return d;
    }

    return { patch, fromHTML };
  })();


  // ─────────────────────────────────────────────
  //  SECTION 4: Template Engine
  // ─────────────────────────────────────────────

  function evaluate(expr, ctx) {
    try {
      const keys = Object.keys(ctx);
      const vals = keys.map(k => {
        const v = ctx[k];
        return (v && typeof v === "object" && "_type" in v) ? v.value : v;
      });
      return new Function(...keys, `"use strict"; return (${expr})`)(...vals);
    } catch (e) {
      _error(`Expression error: ${expr}`, e);
      return undefined;
    }
  }

  function interpolate(str, ctx) {
    return str.replace(/\{\{([\s\S]+?)\}\}/g, (_, expr) => {
      const v = evaluate(expr.trim(), ctx);
      return v === undefined || v === null ? "" : _escape(String(v));
    });
  }

  function _escape(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }


  // ─────────────────────────────────────────────
  //  SECTION 5: Islands Architecture (with lazy loading)
  // ─────────────────────────────────────────────

  const islands = new Map();

  function defineIsland(name, definition) {
    // Allow definition to be a function that returns a definition (for lazy loading)
    if (typeof definition === 'function') {
      islands.set(name, { loader: definition, loaded: false, def: null });
    } else {
      islands.set(name, { loader: null, loaded: true, def: definition });
    }

    // Find existing placeholders and observe them
    document.querySelectorAll(`[page-island="${name}"]`).forEach(el => {
      _hydrateWhen(el, name);
    });
  }

  function _hydrateWhen(el, name) {
    const trigger = el.getAttribute("page-hydrate") || "visible";

    if (trigger === "idle") {
      const cb = () => _hydrateIsland(el, name);
      "requestIdleCallback" in window ? requestIdleCallback(cb) : setTimeout(cb, 200);
    } else if (trigger === "interaction") {
      const events = ["click", "mouseover", "focus", "touchstart"];
      const handler = () => {
        _hydrateIsland(el, name);
        events.forEach(e => el.removeEventListener(e, handler));
      };
      events.forEach(e => el.addEventListener(e, handler, { once: true }));
    } else {
      // Default: visible (IntersectionObserver)
      const obs = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) {
          _hydrateIsland(el, name);
          obs.disconnect();
        }
      }, { rootMargin: "100px" });
      obs.observe(el);
    }
  }

  async function _hydrateIsland(el, name) {
    if (el._hydrated) return;
    el._hydrated = true;

    const islandEntry = islands.get(name);
    if (!islandEntry) return _error(`Island "${name}" not defined`);

    // Lazy load if needed
    let def = islandEntry.def;
    if (islandEntry.loader && !islandEntry.loaded) {
      try {
        def = await islandEntry.loader();
        islandEntry.def = def;
        islandEntry.loaded = true;
      } catch (e) {
        _error(`Failed to load island "${name}":`, e);
        return;
      }
    }

    if (!def) return _error(`Island "${name}" definition missing`);

    const props = _parseProps(el);
    const ctx = def.setup ? def.setup(props, el) : {};

    el.setAttribute("page-hydrated", "");

    if (def.template) {
      const dispose = effect(() => {
        const html = interpolate(def.template, { ...ctx, props });
        const next = morph.fromHTML(html);
        morph.patch(el, next);
      });
      _addCleanup(el, dispose);
    }

    def.mounted?.(el, ctx);
    _emit(el, "page:hydrated", { name, ctx });
  }

  function _parseProps(el) {
    const props = {};
    for (const attr of el.attributes) {
      if (attr.name.startsWith("page-prop-")) {
        const key = _camel(attr.name.slice(10));
        try { props[key] = JSON.parse(attr.value); }
        catch (_) { props[key] = attr.value; }
      }
    }
    return props;
  }


  // ─────────────────────────────────────────────
  //  SECTION 6: Directive Engine (with cleanup)
  // ─────────────────────────────────────────────

  const directives = new Map();

  function directive(name, handler) {
    directives.set(`page-${name}`, handler);
  }

  // Built-in directives
  directive("bind", (el, value, ctx) => {
    const [sigName, prop = "value"] = value.split(":");
    const sig = _resolveSignal(sigName, ctx);
    if (!sig) return;

    const inputHandler = () => { sig.value = el[prop]; };
    el.addEventListener("input", inputHandler);
    el.addEventListener("change", inputHandler);

    const disposeEffect = effect(() => {
      const v = sig.value;
      if (el[prop] !== v) el[prop] = v;
    });

    return () => {
      el.removeEventListener("input", inputHandler);
      el.removeEventListener("change", inputHandler);
      disposeEffect();
    };
  });

  directive("text", (el, value, ctx) => {
    const dispose = effect(() => {
      const v = evaluate(value, ctx);
      if (el.textContent !== String(v ?? "")) el.textContent = String(v ?? "");
    });
    return dispose;
  });

  directive("html", (el, value, ctx) => {
    const dispose = effect(() => {
      const v = evaluate(value, ctx);
      const html = String(v ?? "");
      if (el._lastHtml !== html) {
        el._lastHtml = html;
        const next = morph.fromHTML(html);
        morph.patch(el, next);
      }
    });
    return dispose;
  });

  directive("show", (el, value, ctx) => {
    const dispose = effect(() => {
      const v = evaluate(value, ctx);
      el.style.display = v ? "" : "none";
    });
    return dispose;
  });

  directive("if", (el, value, ctx) => {
    const anchor = document.createComment(`page-if: ${value}`);
    el.parentNode?.insertBefore(anchor, el);
    let mounted = true;
    let currentEl = el;

    const dispose = effect(() => {
      const v = evaluate(value, ctx);
      if (v && !mounted) {
        anchor.parentNode?.insertBefore(currentEl, anchor.nextSibling);
        mounted = true;
      } else if (!v && mounted) {
        if (currentEl.parentNode) {
          _cleanupNode(currentEl);
          currentEl.parentNode.removeChild(currentEl);
        }
        mounted = false;
      }
    });

    // Store cleanup for the effect and anchor
    const cleanup = () => {
      dispose();
      if (currentEl.parentNode) {
        _cleanupNode(currentEl);
        currentEl.parentNode.removeChild(currentEl);
      }
      anchor.parentNode?.removeChild(anchor);
    };
    _addCleanup(el, cleanup);
    return cleanup;
  });

  directive("for", (el, value, ctx) => {
    // Syntax: "item in items" or "item, index in items"
    const match = value.match(/^([\w,\s]+)\s+in\s+(.+)$/);
    if (!match) return _error(`page-for syntax: "item in list" — got: ${value}`);

    const [, vars, listExpr] = match;
    const [itemVar, indexVar] = vars.split(",").map(s => s.trim());
    const template = el.cloneNode(true);
    template.removeAttribute("page-for");
    // Remove any key attribute from template (it's set on each item)
    template.removeAttribute("page-key");

    const anchor = document.createComment(`page-for: ${value}`);
    el.parentNode?.insertBefore(anchor, el);
    el.parentNode?.removeChild(el);
    let renderedNodes = [];
    let currentList = [];

    const disposeEffect = effect(() => {
      const list = evaluate(listExpr, ctx) || [];
      currentList = list;

      // Build new nodes from list
      const newNodes = list.map((item, index) => {
        const clone = template.cloneNode(true);
        const localCtx = { ...ctx, [itemVar]: item };
        if (indexVar) localCtx[indexVar] = index;

        // Set key if provided
        if (clone._pageKey) {
          // If template has a page-key, evaluate it in local context
          const keyExpr = clone._pageKey;
          const key = evaluate(keyExpr, localCtx);
          clone._pageKey = key;
        } else {
          // Fallback: use index
          clone._pageKey = index;
        }

        // Process nested directives on the clone
        _processDirectives(clone, localCtx);

        // Interpolate text nodes
        _interpolateNode(clone, localCtx);
        return clone;
      });

      // Use keyed diff to update the DOM
      const parent = anchor.parentNode;
      if (!parent) return;

      // Build map of old nodes by key
      const oldMap = new Map();
      for (const node of renderedNodes) {
        const key = node._pageKey ?? '__index_' + oldMap.size;
        oldMap.set(key, node);
      }

      // Process new nodes
      let insertBefore = anchor.nextSibling;
      for (const newNode of newNodes) {
        const key = newNode._pageKey;
        const oldNode = oldMap.get(key);
        if (oldNode) {
          // Move if needed and patch
          if (oldNode.parentNode !== parent || oldNode.nextSibling !== insertBefore) {
            parent.insertBefore(oldNode, insertBefore);
          }
          morph.patch(oldNode, newNode);
          oldMap.delete(key);
        } else {
          // Insert new
          parent.insertBefore(newNode, insertBefore);
        }
        insertBefore = newNode.nextSibling;
      }

      // Remove leftover old nodes
      for (const [key, node] of oldMap) {
        _cleanupNode(node);
        if (node.parentNode) parent.removeChild(node);
      }

      renderedNodes = newNodes;
    });

    const cleanup = () => {
      disposeEffect();
      renderedNodes.forEach(node => {
        _cleanupNode(node);
        if (node.parentNode) node.parentNode.removeChild(node);
      });
      anchor.parentNode?.removeChild(anchor);
    };
    _addCleanup(el, cleanup);
    return cleanup;
  });

  directive("on", (el, value, ctx) => {
    // Syntax: "event:handler" with optional modifiers .prevent .stop .once
    // Example: "click.prevent.once:handleClick"
    const parts = value.split(":");
    const eventPart = parts[0];
    const expr = parts.slice(1).join(":");
    let event = eventPart;
    let prevent = false, stop = false, once = false;
    // Parse modifiers
    const evParts = eventPart.split(".");
    if (evParts.length > 1) {
      event = evParts[0];
      for (let i = 1; i < evParts.length; i++) {
        const mod = evParts[i];
        if (mod === "prevent") prevent = true;
        else if (mod === "stop") stop = true;
        else if (mod === "once") once = true;
      }
    }

    const handler = (e) => {
      if (prevent) e.preventDefault();
      if (stop) e.stopPropagation();
      const localCtx = { ...ctx, $event: e, $el: el };
      evaluate(expr, localCtx);
    };
    el.addEventListener(event, handler, { once });
    return () => el.removeEventListener(event, handler);
  });

  directive("class", (el, value, ctx) => {
    const dispose = effect(() => {
      const map = evaluate(value, ctx);
      if (typeof map === "object") {
        Object.entries(map).forEach(([cls, active]) => {
          el.classList.toggle(cls, !!active);
        });
      }
    });
    return dispose;
  });

  directive("style", (el, value, ctx) => {
    const dispose = effect(() => {
      const map = evaluate(value, ctx);
      if (typeof map === "object") {
        Object.entries(map).forEach(([prop, val]) => {
          el.style[prop] = val;
        });
      }
    });
    return dispose;
  });

  directive("animate", (el, value, ctx) => {
    // Syntax: "enter:fadeIn exit:fadeOut duration:300"
    const parts = Object.fromEntries(value.split(" ").map(p => p.split(":")));
    const duration = parseInt(parts.duration || "250");
    el._pageAnimate = { enter: parts.enter, exit: parts.exit, duration };
  });

  directive("portal", (el, value, _ctx) => {
    const target = document.querySelector(value);
    if (!target) return _error(`Portal target "${value}" not found`);
    target.appendChild(el);
    // No cleanup needed (moving element)
  });

  directive("ref", (el, value, ctx) => {
    if (ctx[value] && ctx[value]._type === "signal") {
      ctx[value].value = el;
    } else {
      ctx[value] = el;
    }
  });

  directive("model", (el, value, ctx) => {
    // Two-way model for forms
    const sig = _resolveSignal(value, ctx);
    if (!sig) return;

    const tag = el.tagName.toLowerCase();
    const type = el.type?.toLowerCase();

    const toSignal = () => {
      if (type === "checkbox") sig.value = el.checked;
      else if (type === "number" || type === "range") sig.value = Number(el.value);
      else if (tag === "select" && el.multiple) {
        sig.value = [...el.selectedOptions].map(o => o.value);
      } else sig.value = el.value;
    };

    const toEl = (v) => {
      if (type === "checkbox") el.checked = !!v;
      else if (Array.isArray(v) && tag === "select") {
        [...el.options].forEach(o => o.selected = v.includes(o.value));
      } else if (el.value !== String(v ?? "")) el.value = String(v ?? "");
    };

    const disposeEffect = effect(() => toEl(sig.value));
    el.addEventListener("input", toSignal);
    el.addEventListener("change", toSignal);
    return () => {
      disposeEffect();
      el.removeEventListener("input", toSignal);
      el.removeEventListener("change", toSignal);
    };
  });

  directive("init", (el, value, ctx) => {
    evaluate(value, ctx);
  });

  directive("intersect", (el, value, ctx) => {
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        const localCtx = { ...ctx, $entry: entry, $el: el };
        evaluate(value, localCtx);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  });

  directive("click-outside", (el, value, ctx) => {
    const handler = (e) => {
      if (!el.contains(e.target)) evaluate(value, ctx);
    };
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  });

  directive("key", (el, value, _ctx) => {
    // Store the key expression; it will be evaluated in page-for context
    el._pageKey = value;
  });

  // ─────────────────────────────────────────────
  //  SECTION 7: Gesture Engine (unchanged)
  // ─────────────────────────────────────────────

  directive("gesture", (el, value, ctx) => {
    // value: "swipe-left:handler swipe-right:handler longpress:handler"
    const parts = Object.fromEntries(value.split(" ").filter(Boolean).map(p => {
      const idx = p.indexOf(":");
      return [p.slice(0, idx), p.slice(idx + 1)];
    }));

    let startX, startY, startTime, startDist;
    let longpressTimer;

    el.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      startX = t.clientX; startY = t.clientY; startTime = Date.now();
      if (e.touches.length === 2) {
        const dx = e.touches[1].clientX - e.touches[0].clientX;
        const dy = e.touches[1].clientY - e.touches[0].clientY;
        startDist = Math.hypot(dx, dy);
      }
      if (parts.longpress) {
        longpressTimer = setTimeout(() => {
          evaluate(parts.longpress, { ...ctx, $el: el, $event: e });
        }, 500);
      }
    }, { passive: true });

    el.addEventListener("touchmove", () => clearTimeout(longpressTimer), { passive: true });

    el.addEventListener("touchend", (e) => {
      clearTimeout(longpressTimer);
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      const dt = Date.now() - startTime;
      const dist = Math.hypot(dx, dy);

      if (dist < 10 && dt < 300 && parts.tap) {
        evaluate(parts.tap, { ...ctx, $el: el, $event: e });
        return;
      }

      if (dist > 50) {
        const horizontal = Math.abs(dx) > Math.abs(dy);
        if (horizontal) {
          if (dx < 0 && parts["swipe-left"]) evaluate(parts["swipe-left"], { ...ctx, $dx: dx, $dy: dy, $el: el });
          if (dx > 0 && parts["swipe-right"]) evaluate(parts["swipe-right"], { ...ctx, $dx: dx, $dy: dy, $el: el });
        } else {
          if (dy < 0 && parts["swipe-up"]) evaluate(parts["swipe-up"], { ...ctx, $dx: dx, $dy: dy, $el: el });
          if (dy > 0 && parts["swipe-down"]) evaluate(parts["swipe-down"], { ...ctx, $dx: dx, $dy: dy, $el: el });
        }
      }
    }, { passive: true });

    // Pinch
    if (parts.pinch || parts["pinch-in"] || parts["pinch-out"]) {
      el.addEventListener("touchmove", (e) => {
        if (e.touches.length === 2 && startDist) {
          const dx = e.touches[1].clientX - e.touches[0].clientX;
          const dy = e.touches[1].clientY - e.touches[0].clientY;
          const dist = Math.hypot(dx, dy);
          const scale = dist / startDist;
          if (parts.pinch) evaluate(parts.pinch, { ...ctx, $scale: scale, $el: el });
          if (scale < 0.8 && parts["pinch-in"]) evaluate(parts["pinch-in"], { ...ctx, $scale: scale, $el: el });
          if (scale > 1.2 && parts["pinch-out"]) evaluate(parts["pinch-out"], { ...ctx, $scale: scale, $el: el });
        }
      }, { passive: true });
    }

    // No cleanup needed for touch listeners as they are passive and not stored?
    // We'll store cleanup that removes all listeners? Not easy, we'll rely on element removal cleanup.
  });


  // ─────────────────────────────────────────────
  //  SECTION 8: Form Validation Engine (extended)
  // ─────────────────────────────────────────────

  directive("validate", (el, value, ctx) => {
    // value: JSON rules or a function that returns rules
    let rules;
    try {
      rules = JSON.parse(value);
    } catch (_) {
      rules = evaluate(value, ctx) || {};
    }

    const validSignal = signal(true);
    ctx._formValid = validSignal;

    const validate = () => {
      let allValid = true;
      Object.entries(rules).forEach(([field, fieldRules]) => {
        const input = el.querySelector(`[name="${field}"]`);
        if (!input) return;

        const v = input.value;
        const errors = [];

        if (fieldRules.required && !v.trim()) errors.push("Required");
        if (fieldRules.min && v.length < fieldRules.min) errors.push(`Min ${fieldRules.min} characters`);
        if (fieldRules.max && v.length > fieldRules.max) errors.push(`Max ${fieldRules.max} characters`);
        if (fieldRules.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.push("Valid email required");
        if (fieldRules.url && !/^https?:\/\//.test(v)) errors.push("Valid URL required");
        if (fieldRules.pattern && !new RegExp(fieldRules.pattern).test(v)) errors.push(fieldRules.message || "Invalid format");
        if (fieldRules.match) {
          const other = el.querySelector(`[name="${fieldRules.match}"]`);
          if (other && other.value !== v) errors.push(`Must match ${fieldRules.match}`);
        }
        // Custom validator
        if (fieldRules.validator && typeof fieldRules.validator === 'function') {
          const result = fieldRules.validator(v, input, el);
          if (result !== true) errors.push(result || "Invalid");
        }

        let errEl = el.querySelector(`[page-error="${field}"]`);
        if (!errEl) {
          errEl = document.createElement("span");
          errEl.setAttribute("page-error", field);
          errEl.style.cssText = "color:var(--page-danger,#ef4444);font-size:.8em;display:block;margin-top:2px";
          input.parentNode?.insertBefore(errEl, input.nextSibling);
        }

        errEl.textContent = errors[0] || "";
        input.setAttribute("aria-invalid", errors.length ? "true" : "false");
        if (errors.length) allValid = false;
      });

      validSignal.value = allValid;
      return allValid;
    };

    el.addEventListener("input", validate);
    el.addEventListener("submit", (e) => {
      if (!validate()) e.preventDefault();
    });

    ctx.validate = validate;
    // Cleanup: remove listeners
    return () => {
      el.removeEventListener("input", validate);
      el.removeEventListener("submit", validate);
    };
  });


  // ─────────────────────────────────────────────
  //  SECTION 9: LiveSync — WebSocket real-time
  // ─────────────────────────────────────────────

  directive("live", (el, value, ctx) => {
    const url = value.startsWith("ws") ? value : `ws://${location.host}/${value}`;
    let ws, reconnectTimer;
    let reconnectAttempts = 0;

    const connect = () => {
      try {
        ws = new WebSocket(url);

        ws.addEventListener("message", (e) => {
          try {
            const msg = JSON.parse(e.data);
            if (msg.type === "patch" && msg.html) {
              const next = morph.fromHTML(msg.html);
              morph.patch(el, next);
            } else if (msg.type === "signal" && msg.key && ctx[msg.key]) {
              ctx[msg.key].value = msg.value;
            } else if (msg.type === "event") {
              _emit(el, `page:live:${msg.event}`, msg.data);
            }
          } catch (_) { /* ignore parse errors */ }
        });

        ws.addEventListener("open", () => {
          el.setAttribute("page-live-status", "connected");
          reconnectAttempts = 0;
          _emit(el, "page:live:connect");
        });

        ws.addEventListener("close", () => {
          el.setAttribute("page-live-status", "disconnected");
          const delay = Math.min(3000 * Math.pow(1.5, reconnectAttempts), 30000);
          reconnectTimer = setTimeout(() => {
            reconnectAttempts++;
            connect();
          }, delay);
          _emit(el, "page:live:disconnect");
        });

        ws.addEventListener("error", () => {
          el.setAttribute("page-live-status", "error");
        });

      } catch (e) {
        _error("LiveSync connection failed:", e);
        // Retry
        reconnectTimer = setTimeout(connect, 5000);
      }
    };

    connect();

    // Send helper
    ctx.$send = (data) => ws?.readyState === 1 && ws.send(JSON.stringify(data));

    return () => {
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  });


  // ─────────────────────────────────────────────
  //  SECTION 10: Router — SPA (with prefetch & scroll)
  // ─────────────────────────────────────────────

  const router = (() => {
    const routes = [];
    const currentRoute = signal({ path: "", params: {}, query: {} });
    let outlet = null;
    let scrollPositions = new Map();

    function add(pattern, handler, options = {}) {
      const paramNames = [];
      const regex = new RegExp(
        "^" + pattern.replace(/:(\w+)/g, (_, name) => {
          paramNames.push(name);
          return "([^/]+)";
        }).replace(/\*/g, "(.*)") + "$"
      );
      routes.push({ pattern, regex, paramNames, handler, options });
    }

    function go(path, state = {}) {
      history.pushState(state, "", path);
      handle();
    }

    function replace(path, state = {}) {
      history.replaceState(state, "", path);
      handle();
    }

    async function handle() {
      const path = location.pathname;
      const query = Object.fromEntries(new URLSearchParams(location.search));

      for (const route of routes) {
        const match = path.match(route.regex);
        if (match) {
          const params = {};
          route.paramNames.forEach((n, i) => params[n] = match[i + 1]);

          // Guard
          if (route.options.guard) {
            const ok = await route.options.guard({ path, params, query });
            if (!ok) return;
          }

          batch(() => { currentRoute.value = { path, params, query }; });

          const content = await route.handler({ path, params, query });

          if (outlet && content) {
            // Exit animation
            const exitAnim = outlet._pageAnimate?.exit;
            if (exitAnim) await _animate(outlet, "exit", exitAnim, outlet._pageAnimate?.duration);
            outlet.innerHTML = typeof content === "string" ? content : "";
            _processDirectives(outlet, {});
            // Enter animation
            const enterAnim = outlet._pageAnimate?.enter;
            if (enterAnim) _animate(outlet, "enter", enterAnim, outlet._pageAnimate?.duration);
          }

          // Title
          if (route.options.title) {
            document.title = typeof route.options.title === "function"
              ? route.options.title({ params, query })
              : route.options.title;
          }

          // Scroll restoration
          const scrollKey = path;
          if (scrollPositions.has(scrollKey)) {
            const { x, y } = scrollPositions.get(scrollKey);
            window.scrollTo(x, y);
          } else {
            window.scrollTo(0, 0);
          }

          _emit(document, "page:route", { path, params, query });
          return;
        }
      }
    }

    function prefetch(path) {
      for (const route of routes) {
        if (route.pattern === path && route.options.prefetch) {
          // If prefetch is a function that returns a promise, call it
          if (typeof route.options.prefetch === 'function') {
            route.options.prefetch().catch(() => {});
          }
        }
      }
    }

    // Save scroll on popstate
    window.addEventListener("popstate", () => {
      const key = location.pathname;
      scrollPositions.set(key, { x: window.scrollX, y: window.scrollY });
      handle();
    });

    // Intercept all internal link clicks
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("http") || href.startsWith("//") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
      if (a.hasAttribute("page-external") || a.target === "_blank") return;
      e.preventDefault();
      go(href);
    });

    // Prefetch on hover/focus
    document.addEventListener("mouseover", (e) => {
      const a = e.target.closest("a[href]");
      if (!a) return;
      prefetch(a.getAttribute("href"));
    });

    return { add, go, replace, handle, current: currentRoute, setOutlet: (el) => { outlet = el; } };
  })();


  // ─────────────────────────────────────────────
  //  SECTION 11: Animation Engine (improved exit)
  // ─────────────────────────────────────────────

  const animations = {
    fadeIn: [{ opacity: 0 }, { opacity: 1 }],
    fadeOut: [{ opacity: 1 }, { opacity: 0 }],
    slideUp: [{ transform: "translateY(20px)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
    slideDown: [{ transform: "translateY(-20px)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }],
    slideLeft: [{ transform: "translateX(20px)", opacity: 0 }, { transform: "translateX(0)", opacity: 1 }],
    slideRight: [{ transform: "translateX(-20px)", opacity: 0 }, { transform: "translateX(0)", opacity: 1 }],
    zoomIn: [{ transform: "scale(0.9)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }],
    zoomOut: [{ transform: "scale(1)", opacity: 0 }, { transform: "scale(0.9)", opacity: 0 }],
    pop: [{ transform: "scale(0.8)", opacity: 0 }, { transform: "scale(1.05)", opacity: 1 }, { transform: "scale(1)", opacity: 1 }],
    shake: [{ transform: "translateX(0)" }, { transform: "translateX(-8px)" }, { transform: "translateX(8px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(0)" }],
    pulse: [{ transform: "scale(1)" }, { transform: "scale(1.05)" }, { transform: "scale(1)" }],
    flip: [{ transform: "perspective(400px) rotateY(0deg)" }, { transform: "perspective(400px) rotateY(360deg)" }],
    bounce: [{ transform: "translateY(0)" }, { transform: "translateY(-20px)" }, { transform: "translateY(0)" }],
  };

  function _animate(el, type, name, duration = 250) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
    const animData = el._pageAnimate;
    const animName = name || (animData ? animData[type] : null);
    if (!animName) return Promise.resolve();
    const keyframes = animations[animName];
    if (!keyframes) return Promise.resolve();
    const d = animData?.duration || duration;
    return el.animate(keyframes, { duration: d, easing: "cubic-bezier(0.4,0,0.2,1)", fill: "forwards" }).finished;
  }

  function defineAnimation(name, keyframes) {
    animations[name] = keyframes;
  }


  // ─────────────────────────────────────────────
  //  SECTION 12: Store — Global reactive state with time travel
  // ─────────────────────────────────────────────

  function createStore(initial, options = {}) {
    const history = [];
    const future = [];
    const state = {};
    const subs = new Set();

    Object.keys(initial).forEach(key => {
      state[key] = signal(initial[key], {
        persist: options.persist?.includes(key)
      });
    });

    const snapshot = () => Object.fromEntries(
      Object.entries(state).map(([k, s]) => [k, s.peek()])
    );

    return {
      state,

      get(key) { return state[key]?.value; },

      set(key, value) {
        if (!(key in state)) state[key] = signal(value);
        history.push(snapshot());
        future.length = 0;
        state[key].value = value;
        subs.forEach(fn => fn(snapshot()));
      },

      patch(updates) {
        history.push(snapshot());
        future.length = 0;
        batch(() => Object.entries(updates).forEach(([k, v]) => this.set(k, v)));
      },

      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },

      undo() {
        if (!history.length) return;
        future.push(snapshot());
        const prev = history.pop();
        batch(() => Object.entries(prev).forEach(([k, v]) => {
          if (state[k]) state[k].value = v;
        }));
      },

      redo() {
        if (!future.length) return;
        history.push(snapshot());
        const next = future.pop();
        batch(() => Object.entries(next).forEach(([k, v]) => {
          if (state[k]) state[k].value = v;
        }));
      },

      canUndo: computed(() => history.length > 0),
      canRedo: computed(() => future.length > 0),

      snapshot,
      history,
    };
  }


  // ─────────────────────────────────────────────
  //  SECTION 13: HTTP Client
  // ─────────────────────────────────────────────

  const http = (() => {
    const interceptors = { request: [], response: [], error: [] };
    let defaultHeaders = { "Content-Type": "application/json" };
    let baseURL = "";

    function build(method) {
      return (url, options = {}) => {
        const state = {
          _url: baseURL + url,
          _method: method,
          _body: null,
          _headers: { ...defaultHeaders },
          _target: null,
          _swap: "innerHTML",
          _loading: null,
          _cache: false,
          _retry: 0,
          _timeout: 0,
        };

        const chain = {
          headers(h) { Object.assign(state._headers, h); return chain; },
          body(b) {
            state._body = b instanceof FormData ? b : JSON.stringify(b);
            if (b instanceof FormData) delete state._headers["Content-Type"];
            return chain;
          },
          form(formEl) {
            state._body = new FormData(formEl instanceof Element ? formEl : document.querySelector(formEl));
            delete state._headers["Content-Type"];
            return chain;
          },
          query(q) {
            const params = new URLSearchParams(q);
            state._url += (state._url.includes("?") ? "&" : "?") + params;
            return chain;
          },
          target(selector) { state._target = selector; return chain; },
          swap(mode) { state._swap = mode; return chain; },
          loading(sig) { state._loading = sig; return chain; },
          retry(n) { state._retry = n; return chain; },
          timeout(ms) { state._timeout = ms; return chain; },
          token(t) { state._headers["Authorization"] = `Bearer ${t}`; return chain; },
          csrf(t) { state._headers["X-CSRF-Token"] = t || document.querySelector('meta[name="csrf-token"]')?.content; return chain; },

          async send() {
            let reqOptions = {
              method: state._method,
              headers: state._headers,
              body: ["GET", "HEAD"].includes(state._method) ? undefined : state._body,
            };

            // Request interceptors
            for (const fn of interceptors.request) reqOptions = await fn(reqOptions) || reqOptions;

            if (state._loading) state._loading.value = true;

            const attempt = async (retries) => {
              let controller, timer;
              if (state._timeout) {
                controller = new AbortController();
                timer = setTimeout(() => controller.abort(), state._timeout);
                reqOptions.signal = controller.signal;
              }

              try {
                let res = await fetch(state._url, reqOptions);
                clearTimeout(timer);

                // Response interceptors
                for (const fn of interceptors.response) res = await fn(res) || res;

                if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, response: res });

                const ct = res.headers.get("content-type") || "";
                const data = ct.includes("json") ? await res.json() : await res.text();

                if (state._target) {
                  const targets = document.querySelectorAll(state._target);
                  targets.forEach(el => {
                    const html = typeof data === "string" ? data : JSON.stringify(data);
                    if (state._swap === "outerHTML") el.outerHTML = html;
                    else if (state._swap === "append") el.insertAdjacentHTML("beforeend", html);
                    else if (state._swap === "prepend") el.insertAdjacentHTML("afterbegin", html);
                    else {
                      const next = morph.fromHTML(html);
                      morph.patch(el, next);
                    }
                  });
                }

                return data;

              } catch (err) {
                clearTimeout(timer);
                if (retries > 0) {
                  await new Promise(r => setTimeout(r, 300 * (state._retry - retries + 1)));
                  return attempt(retries - 1);
                }
                for (const fn of interceptors.error) await fn(err);
                throw err;
              } finally {
                if (state._loading) state._loading.value = false;
              }
            };

            return attempt(state._retry);
          }
        };

        chain.go = chain.send;
        return chain;
      };
    }

    return {
      get: build("GET"),
      post: build("POST"),
      put: build("PUT"),
      patch: build("PATCH"),
      delete: build("DELETE"),
      head: build("HEAD"),
      use: (type, fn) => interceptors[type]?.push(fn),
      setBase: (url) => { baseURL = url; },
      setHeaders: (h) => Object.assign(defaultHeaders, h),
    };
  })();


  // ─────────────────────────────────────────────
  //  SECTION 14: Component System (Web Components)
  // ─────────────────────────────────────────────

  const components = new Map();

  function defineComponent(name, definition) {
    if (customElements.get(name)) return;

    const PageElement = class extends HTMLElement {
      constructor() {
        super();
        this._ctx = {};
        this._cleanups = [];
        if (definition.shadow) this.attachShadow({ mode: "open" });
      }

      connectedCallback() {
        const props = _parseProps(this);
        const ctx = definition.setup ? definition.setup(props, this) : {};
        this._ctx = { ...ctx, props, $el: this };

        if (definition.template) {
          const dispose = effect(() => {
            const html = interpolate(definition.template, this._ctx);
            const root = this.shadowRoot || this;
            const next = morph.fromHTML(html);
            morph.patch(root, next);
            _processDirectives(root, this._ctx);
          });
          this._cleanups.push(dispose);
        }

        if (definition.style && this.shadowRoot) {
          const s = document.createElement("style");
          s.textContent = definition.style;
          this.shadowRoot.prepend(s);
        }

        _animate(this, "enter");
        definition.connected?.(this, this._ctx);
        _emit(this, "page:connected");
      }

      disconnectedCallback() {
        this._cleanups.forEach(fn => fn());
        definition.disconnected?.(this, this._ctx);
        // Exit animation
        const exitAnim = this._pageAnimate?.exit;
        if (exitAnim) _animate(this, "exit", exitAnim, this._pageAnimate?.duration);
        _emit(this, "page:disconnected");
      }

      attributeChangedCallback(name, oldVal, newVal) {
        if (oldVal === newVal) return;
        const key = _camel(name.replace("page-prop-", ""));
        if (this._ctx.props) this._ctx.props[key] = newVal;
        definition.attributeChanged?.(name, oldVal, newVal, this, this._ctx);
      }

      static get observedAttributes() {
        return definition.props?.map(p => `page-prop-${p}`) || [];
      }
    };

    customElements.define(name, PageElement);
    components.set(name, definition);
  }


  // ─────────────────────────────────────────────
  //  SECTION 15: Devtools Overlay
  // ─────────────────────────────────────────────

  function _initDevtools() {
    if (!location.search.includes("debug")) return;

    const panel = document.createElement("div");
    panel.id = "page-devtools";
    panel.style.cssText = `
      position:fixed;bottom:0;right:0;width:340px;max-height:50vh;overflow-y:auto;
      background:#0f172a;color:#e2e8f0;font-family:monospace;font-size:12px;
      z-index:99999;border-top:2px solid #3b82f6;border-left:2px solid #3b82f6;
      border-radius:8px 0 0 0;padding:12px;box-shadow:-4px -4px 20px rgba(0,0,0,.5);
    `;

    const header = document.createElement("div");
    header.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;";
    header.innerHTML = `<strong style="color:#3b82f6">⚡ page.js devtools</strong><span style="color:#64748b;font-size:10px">v2.0.0</span>`;

    const body = document.createElement("div");
    body.id = "page-devtools-body";

    panel.appendChild(header);
    panel.appendChild(body);
    document.body.appendChild(panel);

    const update = () => {
      const signals = [..._registry.signals.entries()];
      body.innerHTML = signals.map(([id, sig]) => `
        <div style="margin:4px 0;padding:4px 6px;background:#1e293b;border-radius:4px;border-left:2px solid ${sig._type === 'computed' ? '#f59e0b' : '#10b981'}">
          <span style="color:#94a3b8">${sig._type}</span>
          <span style="color:#3b82f6;margin:0 4px">${id}</span>
          <span style="color:#e2e8f0">${JSON.stringify(sig.peek?.() ?? '').slice(0, 60)}</span>
        </div>
      `).join("");
    };

    setInterval(update, 500);
    update();
  }


  // ─────────────────────────────────────────────
  //  SECTION 16: CSS — Injected utility system
  // ─────────────────────────────────────────────

  const css = {
    inject() {
      if (document.getElementById("page-styles")) return;
      const style = document.createElement("style");
      style.id = "page-styles";
      style.textContent = `
:root {
  --page-primary: #3b82f6;
  --page-secondary: #8b5cf6;
  --page-success: #10b981;
  --page-danger: #ef4444;
  --page-warning: #f59e0b;
  --page-info: #06b6d4;
  --page-surface: #ffffff;
  --page-bg: #f8fafc;
  --page-text: #0f172a;
  --page-muted: #64748b;
  --page-border: #e2e8f0;
  --page-radius: 0.5rem;
  --page-shadow: 0 1px 3px rgba(0,0,0,.1),0 1px 2px rgba(0,0,0,.06);
  --page-shadow-md: 0 4px 6px -1px rgba(0,0,0,.1),0 2px 4px -1px rgba(0,0,0,.06);
  --page-transition: all 0.2s cubic-bezier(0.4,0,0.2,1);
  --page-font: system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
  --page-mono: 'JetBrains Mono','Fira Code',monospace;
}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{font-family:var(--page-font);line-height:1.6;-webkit-text-size-adjust:100%}
body{background:var(--page-bg);color:var(--page-text)}
[page-cloak]{display:none!important}

/* Layout */
.p-container{max-width:1280px;margin:0 auto;padding:0 1.5rem}
.p-flex{display:flex;gap:.75rem}.p-flex-col{flex-direction:column}
.p-grid{display:grid;gap:.75rem}
.p-grid-2{grid-template-columns:repeat(2,1fr)}
.p-grid-3{grid-template-columns:repeat(3,1fr)}
.p-grid-4{grid-template-columns:repeat(4,1fr)}
.p-center{display:flex;align-items:center;justify-content:center}
.p-between{display:flex;align-items:center;justify-content:space-between}
.p-stack{display:flex;flex-direction:column;gap:1rem}

/* Spacing */
.p-p-0{padding:0}.p-p-1{padding:.25rem}.p-p-2{padding:.5rem}.p-p-3{padding:.75rem}.p-p-4{padding:1rem}.p-p-6{padding:1.5rem}.p-p-8{padding:2rem}
.p-px-4{padding-left:1rem;padding-right:1rem}.p-py-2{padding-top:.5rem;padding-bottom:.5rem}
.p-m-0{margin:0}.p-m-auto{margin:auto}.p-mt-4{margin-top:1rem}.p-mb-4{margin-bottom:1rem}
.p-gap-1{gap:.25rem}.p-gap-2{gap:.5rem}.p-gap-3{gap:.75rem}.p-gap-4{gap:1rem}.p-gap-6{gap:1.5rem}

/* Typography */
.p-text-xs{font-size:.75rem}.p-text-sm{font-size:.875rem}.p-text-base{font-size:1rem}
.p-text-lg{font-size:1.125rem}.p-text-xl{font-size:1.25rem}.p-text-2xl{font-size:1.5rem}
.p-text-3xl{font-size:1.875rem}.p-text-4xl{font-size:2.25rem}.p-text-5xl{font-size:3rem}
.p-font-medium{font-weight:500}.p-font-semibold{font-weight:600}.p-font-bold{font-weight:700}
.p-text-center{text-align:center}.p-text-right{text-align:right}
.p-text-muted{color:var(--page-muted)}.p-text-primary{color:var(--page-primary)}
.p-text-success{color:var(--page-success)}.p-text-danger{color:var(--page-danger)}
.p-leading-tight{line-height:1.25}.p-leading-relaxed{line-height:1.75}
.p-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.p-mono{font-family:var(--page-mono)}

/* Buttons */
.p-btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;padding:.5rem 1.25rem;font-size:.875rem;font-weight:500;border-radius:var(--page-radius);cursor:pointer;transition:var(--page-transition);border:1px solid transparent;user-select:none;white-space:nowrap}
.p-btn:focus-visible{outline:2px solid var(--page-primary);outline-offset:2px}
.p-btn:disabled,.p-btn[aria-disabled="true"]{opacity:.5;cursor:not-allowed;pointer-events:none}
.p-btn-primary{background:var(--page-primary);color:#fff}
.p-btn-primary:hover{background:#2563eb;transform:translateY(-1px);box-shadow:var(--page-shadow-md)}
.p-btn-secondary{background:var(--page-secondary);color:#fff}
.p-btn-secondary:hover{background:#7c3aed}
.p-btn-success{background:var(--page-success);color:#fff}
.p-btn-success:hover{background:#059669}
.p-btn-danger{background:var(--page-danger);color:#fff}
.p-btn-danger:hover{background:#dc2626}
.p-btn-ghost{background:transparent;border-color:var(--page-border);color:var(--page-text)}
.p-btn-ghost:hover{background:var(--page-bg)}
.p-btn-outline{background:transparent;border-color:var(--page-primary);color:var(--page-primary)}
.p-btn-outline:hover{background:var(--page-primary);color:#fff}
.p-btn-xs{padding:.25rem .75rem;font-size:.75rem}
.p-btn-sm{padding:.375rem 1rem;font-size:.8rem}
.p-btn-lg{padding:.75rem 2rem;font-size:1rem}
.p-btn-xl{padding:1rem 2.5rem;font-size:1.125rem}
.p-btn-icon{width:2.5rem;height:2.5rem;padding:0}
.p-btn-loading{position:relative;color:transparent!important}
.p-btn-loading::after{content:"";position:absolute;width:1rem;height:1rem;border:2px solid rgba(255,255,255,.4);border-top-color:#fff;border-radius:50%;animation:p-spin 0.6s linear infinite}

/* Cards */
.p-card{background:var(--page-surface);border:1px solid var(--page-border);border-radius:var(--page-radius);box-shadow:var(--page-shadow);overflow:hidden}
.p-card-header{padding:1rem 1.5rem;border-bottom:1px solid var(--page-border);display:flex;align-items:center;justify-content:space-between}
.p-card-body{padding:1.5rem}
.p-card-footer{padding:1rem 1.5rem;border-top:1px solid var(--page-border);background:var(--page-bg)}
.p-card-hover{transition:var(--page-transition)}
.p-card-hover:hover{box-shadow:var(--page-shadow-md);transform:translateY(-2px)}

/* Forms */
.p-form-group{display:flex;flex-direction:column;gap:.25rem;margin-bottom:1rem}
.p-label{font-size:.875rem;font-weight:500;color:var(--page-text)}
.p-input{width:100%;padding:.5rem .75rem;font-size:1rem;font-family:inherit;border:1px solid var(--page-border);border-radius:var(--page-radius);background:var(--page-surface);color:var(--page-text);transition:var(--page-transition)}
.p-input:focus{outline:none;border-color:var(--page-primary);box-shadow:0 0 0 3px rgba(59,130,246,.15)}
.p-input[aria-invalid="true"]{border-color:var(--page-danger)}
.p-input[aria-invalid="true"]:focus{box-shadow:0 0 0 3px rgba(239,68,68,.15)}
.p-input::placeholder{color:var(--page-muted)}
.p-select{appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24'%3E%3Cpath fill='%2364748b' d='M7 10l5 5 5-5z'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right .75rem center}
.p-textarea{min-height:120px;resize:vertical}
.p-checkbox,.p-radio{width:1rem;height:1rem;cursor:pointer;accent-color:var(--page-primary)}
.p-range{width:100%;accent-color:var(--page-primary)}
.p-hint{font-size:.75rem;color:var(--page-muted)}

/* Badges */
.p-badge{display:inline-flex;align-items:center;padding:.2em .6em;font-size:.75rem;font-weight:600;border-radius:9999px;line-height:1}
.p-badge-primary{background:rgba(59,130,246,.15);color:#1d4ed8}
.p-badge-success{background:rgba(16,185,129,.15);color:#065f46}
.p-badge-danger{background:rgba(239,68,68,.15);color:#991b1b}
.p-badge-warning{background:rgba(245,158,11,.15);color:#92400e}
.p-badge-secondary{background:rgba(139,92,246,.15);color:#4c1d95}

/* Alerts / Toasts */
.p-alert{padding:.875rem 1rem;border-radius:var(--page-radius);border-left:4px solid;display:flex;align-items:flex-start;gap:.75rem}
.p-alert-primary{background:rgba(59,130,246,.08);border-color:var(--page-primary);color:#1e40af}
.p-alert-success{background:rgba(16,185,129,.08);border-color:var(--page-success);color:#065f46}
.p-alert-danger{background:rgba(239,68,68,.08);border-color:var(--page-danger);color:#991b1b}
.p-alert-warning{background:rgba(245,158,11,.08);border-color:var(--page-warning);color:#92400e}

/* Toast system */
#page-toasts{position:fixed;top:1rem;right:1rem;z-index:9998;display:flex;flex-direction:column;gap:.5rem;pointer-events:none}
.p-toast{display:flex;align-items:center;gap:.75rem;padding:.875rem 1.25rem;background:var(--page-text);color:white;border-radius:var(--page-radius);box-shadow:0 10px 30px rgba(0,0,0,.25);pointer-events:all;max-width:380px;font-size:.875rem}
.p-toast-success{background:#064e3b;border-left:3px solid var(--page-success)}
.p-toast-danger{background:#450a0a;border-left:3px solid var(--page-danger)}
.p-toast-warning{background:#451a03;border-left:3px solid var(--page-warning)}
.p-toast-info{background:#0c1a3a;border-left:3px solid var(--page-info)}

/* Skeleton */
.p-skeleton{background:linear-gradient(90deg,var(--page-border) 25%,var(--page-bg) 50%,var(--page-border) 75%);background-size:200% 100%;animation:p-shimmer 1.4s ease infinite;border-radius:var(--page-radius)}
.p-skeleton-text{height:1em;border-radius:4px}
.p-skeleton-avatar{width:3rem;height:3rem;border-radius:50%}

/* Loading */
.p-spinner{width:1.5rem;height:1.5rem;border:2px solid var(--page-border);border-top-color:var(--page-primary);border-radius:50%;animation:p-spin 0.6s linear infinite;display:inline-block}
.p-spinner-sm{width:1rem;height:1rem}
.p-spinner-lg{width:2.5rem;height:2.5rem;border-width:3px}

/* Progress */
.p-progress{height:.5rem;background:var(--page-border);border-radius:9999px;overflow:hidden}
.p-progress-bar{height:100%;background:var(--page-primary);transition:width 0.3s ease;border-radius:9999px}

/* Modal */
.p-overlay{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:9990;backdrop-filter:blur(2px)}
.p-modal{background:var(--page-surface);border-radius:var(--page-radius);box-shadow:0 25px 50px rgba(0,0,0,.25);max-width:90vw;max-height:90vh;overflow:auto}
.p-modal-header{padding:1.25rem 1.5rem;border-bottom:1px solid var(--page-border);display:flex;align-items:center;justify-content:space-between}
.p-modal-body{padding:1.5rem}
.p-modal-footer{padding:1.25rem 1.5rem;border-top:1px solid var(--page-border);display:flex;justify-content:flex-end;gap:.75rem}

/* Dropdown */
.p-dropdown{position:relative;display:inline-flex}
.p-dropdown-menu{position:absolute;top:calc(100% + .25rem);left:0;min-width:12rem;background:var(--page-surface);border:1px solid var(--page-border);border-radius:var(--page-radius);box-shadow:var(--page-shadow-md);z-index:100;overflow:hidden}
.p-dropdown-item{padding:.625rem 1rem;display:flex;align-items:center;gap:.5rem;cursor:pointer;font-size:.875rem;transition:var(--page-transition)}
.p-dropdown-item:hover{background:var(--page-bg)}

/* Table */
.p-table{width:100%;border-collapse:collapse;font-size:.875rem}
.p-table th{padding:.75rem 1rem;text-align:left;font-weight:600;border-bottom:2px solid var(--page-border);color:var(--page-muted);white-space:nowrap}
.p-table td{padding:.75rem 1rem;border-bottom:1px solid var(--page-border)}
.p-table tr:last-child td{border-bottom:none}
.p-table-hover tr:hover td{background:var(--page-bg)}
.p-table-striped tr:nth-child(even) td{background:var(--page-bg)}

/* Tabs */
.p-tabs{display:flex;border-bottom:2px solid var(--page-border);gap:0}
.p-tab{padding:.625rem 1.25rem;cursor:pointer;font-size:.875rem;font-weight:500;color:var(--page-muted);border-bottom:2px solid transparent;margin-bottom:-2px;transition:var(--page-transition)}
.p-tab:hover{color:var(--page-text)}
.p-tab.active{color:var(--page-primary);border-bottom-color:var(--page-primary)}
.p-tab-panel{display:none;padding:1.5rem 0}
.p-tab-panel.active{display:block}

/* Avatar */
.p-avatar{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;font-weight:600;background:var(--page-primary);color:#fff;overflow:hidden}
.p-avatar-sm{width:2rem;height:2rem;font-size:.75rem}
.p-avatar-md{width:2.5rem;height:2.5rem;font-size:.875rem}
.p-avatar-lg{width:3.5rem;height:3.5rem;font-size:1.125rem}
.p-avatar-xl{width:5rem;height:5rem;font-size:1.5rem}
.p-avatar-group{display:flex;flex-direction:row-reverse;gap:-0.5rem}.p-avatar-group .p-avatar{border:2px solid var(--page-surface)}

/* Utility */
.p-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);border:0}
.p-hidden{display:none!important}
.p-visible{visibility:visible}
.p-invisible{visibility:hidden}
.p-overflow-hidden{overflow:hidden}
.p-w-full{width:100%}.p-h-full{height:100%}.p-min-h-screen{min-height:100vh}
.p-rounded{border-radius:var(--page-radius)}.p-rounded-full{border-radius:9999px}.p-rounded-none{border-radius:0}
.p-border{border:1px solid var(--page-border)}.p-border-top{border-top:1px solid var(--page-border)}
.p-shadow{box-shadow:var(--page-shadow)}.p-shadow-md{box-shadow:var(--page-shadow-md)}
.p-divide-y>*+*{border-top:1px solid var(--page-border)}
.p-aspect-square{aspect-ratio:1}.p-aspect-video{aspect-ratio:16/9}
.p-pointer{cursor:pointer}.p-select-none{user-select:none}
.p-z-10{z-index:10}.p-z-20{z-index:20}.p-z-50{z-index:50}
.p-fixed{position:fixed}.p-absolute{position:absolute}.p-relative{position:relative}.p-sticky{position:sticky}
.p-top-0{top:0}.p-right-0{right:0}.p-bottom-0{bottom:0}.p-left-0{left:0}.p-inset-0{inset:0}
.p-opacity-0{opacity:0}.p-opacity-50{opacity:.5}.p-opacity-100{opacity:1}

/* Dark mode */
@media(prefers-color-scheme:dark){
  :root{--page-surface:#1e293b;--page-bg:#0f172a;--page-text:#e2e8f0;--page-muted:#94a3b8;--page-border:#334155}
}

/* Responsive */
@media(max-width:768px){
  .p-grid-2,.p-grid-3,.p-grid-4{grid-template-columns:1fr}
  .p-md-hidden{display:none}
  .p-container{padding:0 1rem}
}
@media(min-width:768px){.p-sm-hidden{display:none}}

/* Animations */
@keyframes p-spin{to{transform:rotate(360deg)}}
@keyframes p-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes p-bounce-in{0%{transform:scale(0.5);opacity:0}70%{transform:scale(1.05)}100%{transform:scale(1);opacity:1}}
@keyframes p-fade-in{from{opacity:0}to{opacity:1}}
@keyframes p-slide-up{from{transform:translateY(10px);opacity:0}to{transform:translateY(0);opacity:1}}

/* Live status indicators */
[page-live-status="connected"]::after{content:"●";color:var(--page-success);font-size:.6rem;margin-left:.25rem}
[page-live-status="disconnected"]::after{content:"●";color:var(--page-muted);font-size:.6rem;margin-left:.25rem}
[page-live-status="error"]::after{content:"●";color:var(--page-danger);font-size:.6rem;margin-left:.25rem}
      `;
      document.head.appendChild(style);
    }
  };


  // ─────────────────────────────────────────────
  //  SECTION 17: Toast Notification System
  // ─────────────────────────────────────────────

  const toast = (() => {
    let container;

    function _getContainer() {
      if (!container) {
        container = document.createElement("div");
        container.id = "page-toasts";
        document.body.appendChild(container);
      }
      return container;
    }

    function show(message, type = "info", options = {}) {
      const c = _getContainer();
      const t = document.createElement("div");
      t.className = `p-toast p-toast-${type}`;

      const icons = { success: "✓", danger: "✕", warning: "⚠", info: "ℹ" };
      t.innerHTML = `<span style="font-size:1.1em">${icons[type] || "ℹ"}</span><span style="flex:1">${message}</span>`;

      if (options.action) {
        const btn = document.createElement("button");
        btn.textContent = options.action.label;
        btn.style.cssText = "background:rgba(255,255,255,.15);border:none;color:white;padding:.25rem .75rem;border-radius:4px;cursor:pointer;font-size:.8rem";
        btn.addEventListener("click", options.action.fn);
        t.appendChild(btn);
      }

      if (options.dismissible !== false) {
        const x = document.createElement("button");
        x.innerHTML = "×";
        x.style.cssText = "background:none;border:none;color:white;font-size:1.25rem;cursor:pointer;padding:0;line-height:1;opacity:.7";
        x.addEventListener("click", () => dismiss(t));
        t.appendChild(x);
      }

      c.appendChild(t);
      t.animate([{ opacity: 0, transform: "translateX(20px)" }, { opacity: 1, transform: "translateX(0)" }], { duration: 250, fill: "forwards" });

      const duration = options.duration ?? 4000;
      if (duration > 0) setTimeout(() => dismiss(t), duration);
      return t;
    }

    function dismiss(t) {
      t.animate([{ opacity: 1, transform: "translateX(0)" }, { opacity: 0, transform: "translateX(20px)" }], { duration: 200, fill: "forwards" })
        .finished.then(() => t.remove());
    }

    return {
      success: (msg, opts) => show(msg, "success", opts),
      error:   (msg, opts) => show(msg, "danger", opts),
      warning: (msg, opts) => show(msg, "warning", opts),
      info:    (msg, opts) => show(msg, "info", opts),
      show, dismiss,
    };
  })();


  // ─────────────────────────────────────────────
  //  SECTION 18: Registry & Internal Utilities
  // ─────────────────────────────────────────────

  function _resolveSignal(name, ctx) {
    if (ctx[name]) return ctx[name];
    const parts = name.split(".");
    let v = ctx;
    for (const p of parts) { if (v == null) return null; v = v[p]; }
    return v;
  }

  function _processDirectives(root, ctx) {
    const selector = [...directives.keys()].map(d => `[${d}]`).join(",");
    const all = root.matches?.(selector) ? [root, ...root.querySelectorAll(selector)] : root.querySelectorAll(selector);
    all.forEach(el => {
      directives.forEach((handler, attrName) => {
        if (el.hasAttribute(attrName)) {
          const cleanup = handler(el, el.getAttribute(attrName), ctx);
          if (cleanup) {
            _addCleanup(el, cleanup);
          }
        }
      });
    });
  }

  function _interpolateNode(node, ctx) {
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        const orig = child._origText ?? child.textContent;
        child._origText = orig;
        child.textContent = interpolate(orig, ctx);
      } else {
        _interpolateNode(child, ctx);
      }
    });
  }

  function _emit(el, name, detail = {}) {
    el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
  }

  function _error(...args) {
    console.error("[page.js]", ...args);
  }

  function _camel(str) {
    return str.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  }


  // ─────────────────────────────────────────────
  //  SECTION 19: Scope System
  // ─────────────────────────────────────────────

  function _initScopes() {
    document.querySelectorAll("[page-scope]").forEach(el => {
      const name = el.getAttribute("page-scope");
      const data = window[name] ?? {};
      const ctx = {};

      // Turn plain values into signals
      Object.entries(data).forEach(([k, v]) => {
        if (v && typeof v === "object" && v._type) ctx[k] = v;
        else ctx[k] = signal(v);
      });

      ctx.$el = el;
      ctx.$scope = name;

      // Process directives within scope
      _processDirectives(el, ctx);

      // Interpolate text
      const dispose = effect(() => _interpolateNode(el, ctx));
      _addCleanup(el, dispose);

      el._pageCtx = ctx;
      _emit(el, "page:scope:ready", { name, ctx });
    });
  }


  // ─────────────────────────────────────────────
  //  SECTION 20: Init & Public API
  // ─────────────────────────────────────────────

  function init(options = {}) {
    if (options.base) http.setBase(options.base);
    if (options.headers) http.setHeaders(options.headers);

    css.inject();
    _initScopes();
    _initDevtools();

    // Islands
    document.querySelectorAll("[page-island]").forEach(el => {
      const name = el.getAttribute("page-island");
      if (islands.has(name)) _hydrateWhen(el, name);
    });

    // Router outlet
    const outlet = document.querySelector("[page-outlet]");
    if (outlet) router.setOutlet(outlet);
    router.handle();

    // Remove [page-cloak] after init
    document.querySelectorAll("[page-cloak]").forEach(el => el.removeAttribute("page-cloak"));

    _emit(document, "page:ready");
    return page;
  }

  // ─── Public API ───────────────────────────────

  const page = {
    // Core reactivity
    signal,
    computed,
    effect,
    batch,

    // Islands
    island: defineIsland,

    // Components
    component: defineComponent,

    // Routing
    router,
    route: (pattern, handler, opts) => { router.add(pattern, handler, opts); return page; },
    go: (path) => router.go(path),

    // HTTP
    http,
    get: http.get,
    post: http.post,
    put: http.put,
    patch: http.patch,
    delete: http.delete,

    // Store
    store: createStore,

    // UI
    toast,
    css,

    // Directives
    directive,

    // Animations
    animate: defineAnimation,
    animations,

    // Morphing
    morph,

    // Utilities
    interpolate,
    evaluate,

    // Init
    init,

    // Version
    version: "2.0.0",

    // Helpers
    $: (s) => document.querySelector(s),
    $$: (s) => [...document.querySelectorAll(s)],
    on: (el, event, handler) => {
      const target = typeof el === "string" ? document.querySelector(el) : el;
      target?.addEventListener(event, handler);
      return () => target?.removeEventListener(event, handler);
    },
    emit: _emit,
    ready: (fn) => {
      if (document.readyState !== "loading") fn();
      else document.addEventListener("DOMContentLoaded", fn);
    },
  };

  // ─── Auto-init on DOMContentLoaded ────────────
  document.addEventListener("DOMContentLoaded", () => {
    if (!document.querySelector("[page-manual]")) page.init();
  });

  // ─── Expose globally ──────────────────────────
  global.page = page;

  if (typeof module !== "undefined" && module.exports) module.exports = page;

})(typeof window !== "undefined" ? window : global);


/* ============================================================================
   page.js v2.0.0 — QUICK REFERENCE
   ============================================================================

   [ see readme2.0.0.md ]
   ============================================================================ */
