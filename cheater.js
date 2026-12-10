// ==UserScript==
// @name         Tipp10 Auto-Tipper
// @namespace    local
// @version      3.0
// @description  Tippt in Tipp10 automatisch: A/min, Fehlerquote und Zeit einstellbar (live per Regler)
// @match        https://*.tipp10.com/*
// @match        https://tipp10.com/*
// @grant        none
// ==/UserScript==

(() => {
    'use strict';
    if (window.__tippAuto) window.__tippAuto.destroy();
  
    let running = false;
    const sentLog = []; // was das Skript gesendet hat
    const realLog = []; // was du selbst getippt hast
    const logPush = (arr, s) => { arr.push(s); if (arr.length > 14) arr.shift(); };
  
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const rand = (a, b) => a + Math.random() * (b - a);
    const short = (el) =>
      !el ? '?' : (el.tagName || '?').toLowerCase() +
        (el.getAttribute && el.getAttribute('class') ? '.' + el.getAttribute('class').trim().split(/\s+/).join('.') : '');
  
    // ---------- Oberfläche (Shadow DOM, damit die Seite das Design nicht stört) ----------
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box}
        .box{width:290px;background:#16161d;color:#eee;font:13px/1.4 system-ui,sans-serif;border:1px solid #555;
          border-radius:10px;box-shadow:0 6px 20px #000a;user-select:none}
        .head{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;cursor:move;
          font-weight:600;border-bottom:1px solid #333}
        .head button{all:unset;cursor:pointer;padding:0 8px;font-size:18px;line-height:1}
        .body{padding:10px}
        .ctl{margin-bottom:12px}
        .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px}
        .top span{font-size:12px;color:#bbb}
        input[type=number]{width:72px;background:#2a2a35;color:#fff;border:1px solid #555;border-radius:4px;padding:3px 5px}
        input[type=range]{width:100%;accent-color:#7c6cff;margin:0}
        .row{display:flex;gap:6px;margin-top:6px}
        button.b{flex:1;padding:6px;background:#3b3b4d;color:#fff;border:0;border-radius:5px;cursor:pointer;font:inherit}
        button.b:hover{background:#51516b}
        button.go{background:#3a7d44}button.go:hover{background:#47995a}
        button.no{background:#8a3a3a}button.no:hover{background:#a64848}
        .stats{margin-top:10px;font-size:14px;font-weight:600;color:#8fd18f}
        .status{margin-top:4px;font-size:12px;color:#9cf;word-break:break-word}
        textarea{display:none;width:100%;height:90px;margin-top:6px;background:#0e0e13;color:#ddd;border:1px solid #555;
          border-radius:4px;font:11px/1.3 monospace;user-select:text}
      </style>
      <div class="box">
        <div class="head"><span>Tipp10 Auto-Tipper 3.1</span><button data-a="fold" title="Ein-/Ausklappen">–</button></div>
        <div class="body">
          <div class="ctl">
            <div class="top"><span>Anschläge pro Minute</span><input data-k="apmN" type="number" min="30" max="2000" value="250"></div>
            <input data-k="apmR" type="range" min="50" max="1000" step="5" value="250">
          </div>
          <div class="ctl">
            <div class="top"><span>Fehlerquote in %</span><input data-k="errN" type="number" min="0" max="50" step="0.1" value="2"></div>
            <input data-k="errR" type="range" min="0" max="20" step="0.5" value="2">
          </div>
          <div class="ctl">
            <div class="top"><span>Zeit in Minuten (0 = bis Textende)</span><input data-k="timeN" type="number" min="0" step="0.5" value="10"></div>
          </div>
          <div class="row"><button class="b go" data-a="start">Start</button><button class="b no" data-a="stop">Stopp</button></div>
          <div class="row"><button class="b" data-a="diag">Diagnose kopieren</button></div>
          <textarea data-k="report" readonly></textarea>
          <div class="stats" data-k="stats"></div>
          <div class="status" data-k="status">Öffne eine Übung (Text muss sichtbar sein) und klicke auf Start.</div>
        </div>
      </div>`;
    document.body.append(host);
  
    const ui = {};
    root.querySelectorAll('[data-k]').forEach((el) => (ui[el.dataset.k] = el));
    const setStatus = (s) => (ui.status.textContent = s);
  
    // Deine echten Tastendrücke mitschreiben (für die Diagnose)
    const realListener = (e) => {
      if (!e.isTrusted || host.contains(e.target)) return;
      logPush(realLog, `${e.type} key=${e.key} data=${e.data ?? '-'} ziel=${short(e.target)}`);
    };
    ['keydown', 'keypress', 'keyup', 'input'].forEach((t) => document.addEventListener(t, realListener, true));
  
    // Regler <-> Zahlenfeld synchron halten (auch während des Tippens)
    const bind = (r, n) => {
      r.addEventListener('input', () => (n.value = r.value));
      n.addEventListener('input', () => { if (n.value !== '') r.value = n.value; });
    };
    bind(ui.apmR, ui.apmN);
    bind(ui.errR, ui.errN);
  
    const getApm = () => Math.max(10, parseFloat(ui.apmN.value) || 250);
    const getErr = () => Math.min(Math.max(parseFloat(ui.errN.value) || 0, 0), 50) / 100;
    const getSecs = () => Math.max(0, parseFloat(ui.timeN.value) || 0) * 60; // Feld ist in Minuten
    const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  
    // Buttons sollen keinen Fokus von der Seite wegnehmen
    root.addEventListener('mousedown', (e) => {
      if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
    });
    // Eigene Tastatureingaben im Panel sollen nicht auf der Seite landen
    ['keydown', 'keypress', 'keyup'].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
  
    // Panel verschieben
    root.querySelector('.head').addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const r = host.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const mv = (ev) => {
        host.style.left = Math.max(0, ev.clientX - dx) + 'px';
        host.style.top = Math.max(0, ev.clientY - dy) + 'px';
        host.style.right = 'auto';
        host.style.bottom = 'auto';
      };
      const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    });
  
    // Ein-/Ausklappen
    const bodyEl = root.querySelector('.body');
    const foldBtn = root.querySelector('[data-a=fold]');
    foldBtn.onclick = () => {
      const hidden = bodyEl.style.display === 'none';
      bodyEl.style.display = hidden ? '' : 'none';
      foldBtn.textContent = hidden ? '–' : '+';
    };
  
    // ---------- Tipp10-Seite lesen ----------
    // Tipp10 zeigt den Text in drei Teilen:
    //   #previous  = schon getippt, #selection = aktueller Buchstabe, #next = Rest
    const $ = (id) => document.getElementById(id);
    const txt = (el) => (el ? el.textContent || '' : '');
    const fpText = () => txt($('previous')) + '\u0001' + txt($('selection')) + '\u0001' + txt($('next'));
    const fpFull = () => fpText() + '\u0001' + ($('selection') ? $('selection').className : '');
    const prog = () => txt($('previous')) + '\u0001' + txt($('next'));
    const curChar = () => {
      const t = txt($('selection')).replace(/\u00a0/g, ' ').replace(/\u21b5/g, '\n'); // ↵ = Enter
      return t.length ? t[0] : '';
    };
    const msgVisible = () => {
      const m = $('tickermessage');
      return !!m && getComputedStyle(m).display !== 'none' && txt(m).trim() !== '';
    };
    const findInput = () => {
      const found =
        document.querySelector('#training textarea') || document.querySelector('textarea.greydark') || document.querySelector('textarea');
      if (found) return found;
      const a = document.activeElement;
      return a && a !== host ? a : document.body;
    };
  
    async function waitChange(before, maxMs) {
      const t = performance.now();
      while (performance.now() - t < maxMs) {
        if (fpFull() !== before) return true;
        await sleep(8);
      }
      return fpFull() !== before;
    }
  
    // ---------- Tasten simulieren ----------
    const rows = ['qwertzuiop', 'asdfghjkl', 'yxcvbnm'];
    function wrongKey(ch) {
      const lower = ch.toLowerCase();
      for (const row of rows) {
        const c = row.indexOf(lower);
        if (c === -1) continue;
        const opts = [row[c - 1], row[c + 1]].filter(Boolean);
        const w = opts[Math.floor(Math.random() * opts.length)];
        return ch === lower ? w : w.toUpperCase();
      }
      const pool = 'asdfjklö'.split('').filter((x) => x !== ch);
      return pool[Math.floor(Math.random() * pool.length)];
    }
  
    const isTextField = (el) =>
      el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search)?$/i.test(el.type)) || el.isContentEditable);
  
    function insertText(el, s) {
      if (el.isContentEditable) { document.execCommand('insertText', false, s); return; }
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, el.value + s);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: s, inputType: 'insertText' }));
    }
  
    // Wie eine echte Taste: keydown -> keypress -> (Text einfügen/input) -> keyup
    function pressKey(target, ch) {
      const enter = ch === '\n';
      const letter = /[a-z]/i.test(ch);
      const code = enter ? 'Enter' : ch === ' ' ? 'Space' : letter ? 'Key' + ch.toUpperCase() : /[0-9]/.test(ch) ? 'Digit' + ch : '';
      const kc = enter ? 13 : letter ? ch.toUpperCase().charCodeAt(0) : ch.charCodeAt(0);
      const cc = enter ? 13 : ch.charCodeAt(0);
      const base = { key: enter ? 'Enter' : ch, code, keyCode: kc, which: kc, bubbles: true, cancelable: true, composed: true, view: window };
      const down = target.dispatchEvent(new KeyboardEvent('keydown', base));
      const press = down && target.dispatchEvent(new KeyboardEvent('keypress', { ...base, charCode: cc, keyCode: cc, which: cc }));
      if (down && press && isTextField(target)) insertText(target, enter ? '\n' : ch);
      target.dispatchEvent(new KeyboardEvent('keyup', base));
    }
  
    // ---------- Hauptschleife ----------
    async function start() {
      if (running) return;
      if (!$('selection')) return setStatus('Keine Tipp10-Übung gefunden. Öffne eine Übung, bei der der Text sichtbar ist.');
  
      running = true;
      ui.stats.textContent = '';
      for (let s = 2; s > 0 && running; s--) {
        setStatus(`Start in ${s} …`);
        await sleep(1000);
      }
      if (!running) return;
  
      let target = findInput();
      if (target.focus) target.focus({ preventScroll: true });
  
      const t0 = performance.now();
      let nextAt = t0;
      let typed = 0, errors = 0, emptySince = null, lastUi = 0, noProg = 0;
      let reason = 'Fertig';
  
      const updateStats = () => {
        const sec = (performance.now() - t0) / 1000;
        const secs = getSecs();
        ui.stats.textContent =
          `${sec > 0.5 ? Math.round((typed / sec) * 60) : 0} A/min · ${typed ? ((errors / typed) * 100).toFixed(1) : '0.0'} % Fehler · ` +
          `${fmt(sec)}${secs ? ' / ' + fmt(secs) : ''} min`;
      };
  
      // Übung starten, falls die Seite auf die Leertaste wartet ("Leertaste startet das Diktat")
      if (msgVisible()) {
        setStatus('Starte die Übung mit der Leertaste …');
        pressKey(target, ' ');
        logPush(sentLog, 'START " "');
        for (let k = 0; k < 40 && running && msgVisible(); k++) await sleep(50);
        await sleep(200);
      }
      setStatus('Läuft … Regler können live verstellt werden.');
  
      while (running) {
        const now = performance.now();
        const secs = getSecs();
        if (secs > 0 && (now - t0) / 1000 >= secs) { reason = 'Zeit abgelaufen'; break; }
        if (now - lastUi > 250) { lastUi = now; updateStats(); }
  
        if (!$('selection')) { reason = 'Übung beendet'; break; }
        if (!target.isConnected) target = findInput();
  
        // Anzeige muss ruhig sein, bevor wir den aktuellen Buchstaben lesen
        const f1 = fpText();
        await sleep(8);
        if (fpText() !== f1) continue;
  
        const ch = curChar();
        if (!ch) {
          emptySince ??= now;
          if (now - emptySince > 2500) { reason = 'Textende erreicht'; break; }
          await sleep(50);
          continue;
        }
        emptySince = null;
  
        // Werte bei jedem Zeichen neu lesen => live änderbar
        const base = 60000 / getApm();
        const errRate = getErr();
        if (nextAt < now - 200) nextAt = now; // kein Nachholen nach Pausen
  
        if (errRate > 0 && ch !== '\n' && Math.random() < errRate) {
          const w = wrongKey(ch);
          const beforeFp = fpFull();
          const beforeProg = prog();
          pressKey(target, w);
          logPush(sentLog, `FEHLER ${JSON.stringify(w)} statt ${JSON.stringify(ch)}`);
          errors++; typed++;
          await waitChange(beforeFp, 150);
          const advanced = prog() !== beforeProg; // Seite rückt trotz Fehler weiter?
          nextAt += base * (advanced ? rand(0.6, 1.4) : rand(0.8, 1.6));
          await sleep(Math.max(0, nextAt - performance.now()));
          if (advanced) continue;
        }
  
        const beforeFp = fpFull();
        const beforeProg = prog();
        pressKey(target, ch);
        logPush(sentLog, JSON.stringify(ch));
        typed++;
        await waitChange(beforeFp, 250);
  
        if (prog() === beforeProg) {
          if (++noProg >= 5) { reason = 'Die Seite nimmt die Tasten nicht an – bitte Diagnose senden'; break; }
        } else {
          noProg = 0;
        }
  
        nextAt += base * rand(0.6, 1.4);
        await sleep(Math.max(0, nextAt - performance.now()));
      }
  
      running = false;
      updateStats();
      setStatus(`${reason}: ${typed} Anschläge, ${errors} Fehler`);
    }
  
    const stop = () => { running = false; };
  
    // ---------- Diagnose ----------
    function buildReport() {
      const sel = $('selection'), msg = $('tickermessage');
      const out = ['Tipp10-Diagnose (Skript 3.1)'];
      out.push(`selection: ${JSON.stringify(txt(sel))} class=${sel ? sel.className : '-'}`);
      out.push(`previous (Ende): ${JSON.stringify(txt($('previous')).slice(-30))}`);
      out.push(`next (Anfang): ${JSON.stringify(txt($('next')).slice(0, 30))}`);
      out.push(`tickermessage: display=${msg ? getComputedStyle(msg).display : '-'} text=${JSON.stringify(txt(msg).slice(0, 40))}`);
      out.push('Eingabefeld: ' + short(findInput()) + '; aktiv: ' + short(document.activeElement));
      out.push('Deine echten Tasten: ' + (realLog.join(' ; ') || '(keine)'));
      out.push('Vom Skript gesendet: ' + (sentLog.join(' ; ') || '(nichts)'));
      return out.join('\n');
    }
  
    function diagnose() {
      const report = buildReport();
      ui.report.style.display = 'block';
      ui.report.value = report;
      ui.report.focus();
      ui.report.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { /* ignorieren */ }
      if (!ok && navigator.clipboard) navigator.clipboard.writeText(report).then(() => (ok = true), () => {});
      setStatus(ok ? 'Diagnose kopiert – im Chat mit Strg+V einfügen.' : 'Diagnose markiert – mit Strg+C kopieren und im Chat einfügen.');
    }
  
    root.querySelector('[data-a=start]').onclick = start;
    root.querySelector('[data-a=stop]').onclick = stop;
    root.querySelector('[data-a=diag]').onclick = diagnose;
  
    const onKey = (e) => { if (e.isTrusted && e.key === 'Escape') stop(); };
    document.addEventListener('keydown', onKey, true);
  
    window.__tippAuto = {
      destroy() {
        running = false;
        document.removeEventListener('keydown', onKey, true);
        ['keydown', 'keypress', 'keyup', 'input'].forEach((t) => document.removeEventListener(t, realListener, true));
        host.remove();
        delete window.__tippAuto;
      },
    };
  })();
  