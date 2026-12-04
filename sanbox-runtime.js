/* Sanbox Logística — adaptador para rodar o painel fora do claude.ai (GitHub Pages + Firebase).
   O painel usa window.claude.use('db' | 'user' | 'assets' | 'downloads' | 'mcp').
   Este arquivo cria esse mesmo objeto, ligado ao Firebase:
   - db        → Cloud Firestore (mesma interface: collection/doc/get/set/update/delete/where/orderBy/limit/onSnapshot)
   - user      → login com Google + papel cadastrado na coleção "acesso" (leitura | edicao | admin)
   - assets    → anexos gravados no Firestore em partes (sem Cloud Storage, para ficar no plano gratuito)
   - downloads → download direto no navegador
   - mcp       → indisponível (o botão que aciona tarefas do Claude fica desligado)
   Nenhuma senha ou token fica neste arquivo. */
(function () {
  'use strict';
  window.SBX_SITE = true; // o painel usa isto para não exportar o próprio código quando roda no site

  const CFG = window.SBX_FIREBASE_CONFIG;
  if (!CFG || !window.firebase) { console.error('Sanbox: Firebase não carregou.'); return; }
  const app = firebase.initializeApp(CFG);
  const auth = firebase.auth();
  const fs = firebase.firestore();
  try { fs.settings({ ignoreUndefinedProperties: true, merge: true }); } catch (e) {}
  try { fs.enablePersistence({ synchronizeTabs: true }).catch(() => {}); } catch (e) {}

  /* ---------- codificação: o Firestore não aceita lista dentro de lista ---------- */
  const AA = '__sbx_aa';
  const isPlain = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
  function enc(v) {
    // listas dentro de listas não são aceitas pelo Firestore; listas longas (ex.: itens de pedidos e CT-e) viram texto
    // para não estourar o limite de 40 mil entradas de índice por documento
    if (Array.isArray(v)) return (v.length > 200 || v.some(Array.isArray)) ? { [AA]: JSON.stringify(v) } : v.map(enc);
    if (isPlain(v)) { const o = {}; for (const k of Object.keys(v)) if (v[k] !== undefined) o[k] = enc(v[k]); return o; }
    return v;
  }
  function dec(v) {
    if (Array.isArray(v)) return v.map(dec);
    if (isPlain(v)) {
      const ks = Object.keys(v);
      if (ks.length === 1 && ks[0] === AA && typeof v[AA] === 'string') { try { return JSON.parse(v[AA]); } catch (e) { return v; } }
      const o = {}; for (const k of ks) o[k] = dec(v[k]); return o;
    }
    if (v && typeof v.toDate === 'function' && typeof v.seconds === 'number') return v.toDate().toISOString();
    return v;
  }
  const CODES = { 'permission-denied': 'invalid_argument', 'unauthenticated': 'invalid_argument', 'invalid-argument': 'invalid_argument', 'resource-exhausted': 'resource_exhausted', 'not-found': 'not_found', 'already-exists': 'already_exists', 'failed-precondition': 'failed_precondition', 'unavailable': 'unavailable' };
  function mapErr(e) {
    const err = new Error(e && e.message || 'Erro na base');
    err.code = (e && CODES[e.code]) || (e && e.code) || 'unknown';
    err.firebaseCode = e && e.code;
    return err;
  }
  const wrapP = p => p.catch(e => { throw mapErr(e); });
  const setOpts = o => (o && (o.merge || o.mergeFields)) ? { merge: !!o.merge, ...(o.mergeFields ? { mergeFields: o.mergeFields } : {}) } : undefined;

  /* ---------- snapshots ---------- */
  function wDocSnap(s) {
    const raw = s.exists ? s.data() : undefined;
    let cache;
    return {
      id: s.id, exists: s.exists, ref: wDoc(s.ref),
      data: () => (raw === undefined ? undefined : (cache || (cache = dec(raw)))),
      get: f => { const d = raw === undefined ? undefined : (cache || (cache = dec(raw))); return d ? f.split('.').reduce((a, k) => (a == null ? a : a[k]), d) : undefined; },
      metadata: s.metadata
    };
  }
  function wQuerySnap(q) {
    const docs = q.docs.map(wDocSnap);
    return {
      docs, size: q.size, empty: q.empty, metadata: q.metadata,
      forEach: fn => docs.forEach(fn),
      docChanges: () => q.docChanges().map(c => ({ type: c.type, oldIndex: c.oldIndex, newIndex: c.newIndex, doc: wDocSnap(c.doc) }))
    };
  }
  function listen(target, wrapSnap, args) {
    let next, error, opts;
    if (typeof args[0] === 'object' && args[0] && typeof args[0] !== 'function' && !args[0].next) { opts = args[0]; next = args[1]; error = args[2]; }
    else if (args[0] && typeof args[0] === 'object' && args[0].next) { next = args[0].next.bind(args[0]); error = args[0].error && args[0].error.bind(args[0]); }
    else { next = args[0]; error = args[1]; }
    const on = s => { try { next && next(wrapSnap(s)); } catch (e) { console.error(e); } };
    const onErr = e => { if (error) error(mapErr(e)); else console.warn('Sanbox: leitura recusada', e && e.code); };
    return opts ? target.onSnapshot(opts, on, onErr) : target.onSnapshot(on, onErr);
  }

  /* ---------- referências ---------- */
  function wQuery(q) {
    return {
      where: (...a) => wQuery(q.where(...a)),
      orderBy: (...a) => wQuery(q.orderBy(...a)),
      limit: n => wQuery(q.limit(n)),
      limitToLast: n => wQuery(q.limitToLast(n)),
      startAfter: (...a) => wQuery(q.startAfter(...a)),
      startAt: (...a) => wQuery(q.startAt(...a)),
      endAt: (...a) => wQuery(q.endAt(...a)),
      endBefore: (...a) => wQuery(q.endBefore(...a)),
      get: () => wrapP(q.get()).then(wQuerySnap),
      onSnapshot: (...a) => listen(q, wQuerySnap, a)
    };
  }
  function wColl(c) {
    const base = wQuery(c);
    return Object.assign(base, {
      id: c.id, path: c.path,
      doc: id => wDoc(id == null ? c.doc() : c.doc(String(id))),
      add: data => wrapP(c.add(enc(data))).then(wDoc)
    });
  }
  function wDoc(d) {
    return {
      id: d.id, path: d.path,
      collection: p => wColl(d.collection(p)),
      get: () => wrapP(d.get()).then(wDocSnap),
      set: (data, o) => wrapP(d.set(enc(data), setOpts(o) || {})),
      update: (...a) => {
        if (a.length === 1 && isPlain(a[0])) { const o = {}; for (const k of Object.keys(a[0])) if (a[0][k] !== undefined) o[k] = enc(a[0][k]); return wrapP(d.update(o)); }
        const b = a.slice(); for (let i = 1; i < b.length; i += 2) b[i] = enc(b[i]); return wrapP(d.update(...b));
      },
      delete: () => wrapP(d.delete()),
      onSnapshot: (...a) => listen(d, wDocSnap, a),
      _raw: d
    };
  }
  const rawOf = r => (r && r._raw) || r;
  const DB = Object.freeze({
    collection: p => wColl(fs.collection(p)),
    doc: p => wDoc(fs.doc(p)),
    batch: () => {
      const b = fs.batch();
      const w = {
        set: (r, data, o) => { b.set(rawOf(r), enc(data), setOpts(o) || {}); return w; },
        update: (r, data) => { const o = {}; for (const k of Object.keys(data)) if (data[k] !== undefined) o[k] = enc(data[k]); b.update(rawOf(r), o); return w; },
        delete: r => { b.delete(rawOf(r)); return w; },
        commit: () => wrapP(b.commit())
      };
      return w;
    },
    serverTimestamp: () => new Date().toISOString()
  });

  /* ---------- login e acesso ---------- */
  let conta = null; // { uid, email, nome, papel }
  const perfis = new Map();
  let resolver; const pronto = new Promise(r => { resolver = r; });

  const CSS = `#sbxLogin{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:#F4F4F4;font-family:Hind,system-ui,sans-serif;color:#313131}
  #sbxLogin .bx{background:#fff;border:1px solid #DEDEDE;border-top:4px solid #FF7123;border-radius:14px;padding:28px 30px;max-width:380px;width:calc(100% - 32px);text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.08)}
  #sbxLogin h1{font-size:20px;margin:0 0 6px} #sbxLogin p{margin:8px 0;color:#6B6B6B;font-size:14.5px;line-height:1.45}
  #sbxLogin button{margin-top:14px;font:600 15px Hind,system-ui,sans-serif;background:#FF7123;color:#231A14;border:0;border-radius:8px;padding:10px 18px;cursor:pointer}
  #sbxLogin button.sec{background:#fff;color:#313131;border:1px solid #BDBDBD;margin-left:6px}
  @media (prefers-color-scheme: dark){#sbxLogin{background:#161616;color:#ECECEC}#sbxLogin .bx{background:#1F1F1F;border-color:#343434}#sbxLogin button.sec{background:#1F1F1F;color:#ECECEC}}
  #sbxConta{position:fixed;right:10px;bottom:10px;z-index:50;font:500 12px Hind,system-ui,sans-serif;background:rgba(49,49,49,.85);color:#fff;border-radius:999px;padding:4px 10px;display:flex;gap:8px;align-items:center}
  #sbxConta button{all:unset;cursor:pointer;color:#FFB48A;font-weight:600}`;
  function tela(html) {
    let el = document.getElementById('sbxLogin');
    if (!el) {
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      el = document.createElement('div'); el.id = 'sbxLogin'; document.body.appendChild(el);
    }
    el.innerHTML = `<div class="bx"><h1>Sanbox Logística</h1>${html}</div>`;
    return el;
  }
  const fechaTela = () => { const el = document.getElementById('sbxLogin'); if (el) el.remove(); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function entrar() {
    const prov = new firebase.auth.GoogleAuthProvider();
    prov.setCustomParameters({ prompt: 'select_account' });
    auth.signInWithPopup(prov).catch(e => {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) return auth.signInWithRedirect(prov);
      if (e && e.code === 'auth/unauthorized-domain') tela('<p>Este endereço ainda não está autorizado no Firebase (Authentication › Configurações › Domínios autorizados).</p>');
    });
  }
  function selo() {
    if (!conta || document.getElementById('sbxConta')) return;
    const d = document.createElement('div'); d.id = 'sbxConta';
    d.innerHTML = `<span>${esc(conta.email)} · ${esc({ leitura: 'consulta', edicao: 'edição', admin: 'admin' }[conta.papel] || conta.papel)}</span><button type="button">Sair</button>`;
    d.querySelector('button').onclick = () => auth.signOut().then(() => location.reload());
    document.body.appendChild(d);
  }
  function inicio() {
    const go = () => {
      auth.onAuthStateChanged(async u => {
        if (!u) {
          tela('<p>Entre com a sua conta Google autorizada.</p><button type="button" id="sbxEntrar">Entrar com Google</button>');
          document.getElementById('sbxEntrar').onclick = entrar;
          return;
        }
        const email = String(u.email || '').toLowerCase();
        tela('<p>Conferindo o seu acesso…</p>');
        let papel = null;
        try { const s = await fs.collection('acesso').doc(email).get(); if (s.exists) papel = s.data().papel || 'leitura'; } catch (e) {}
        if (!papel) {
          tela(`<p>O e-mail <b>${esc(email)}</b> não tem acesso a este painel.</p><p>Peça acesso à Rafaele (logística).</p><button type="button" class="sec" id="sbxSair">Usar outra conta</button>`);
          document.getElementById('sbxSair').onclick = () => auth.signOut();
          return;
        }
        conta = { uid: u.uid, email, nome: u.displayName || email, papel };
        try { await fs.collection('usuarios').doc(u.uid).set({ nome: conta.nome, email, ultimoAcesso: new Date().toISOString() }, { merge: true }); } catch (e) {}
        fechaTela(); selo();
        resolver(true);
      });
    };
    if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
  }
  inicio();

  const podeEditar = () => !!conta && (conta.papel === 'edicao' || conta.papel === 'admin');
  async function perfisDe(ids) {
    const out = {};
    await Promise.all([...new Set((ids || []).filter(Boolean))].map(async id => {
      if (!perfis.has(id)) { try { const s = await fs.collection('usuarios').doc(String(id)).get(); perfis.set(id, s.exists ? s.data() : null); } catch (e) { perfis.set(id, null); } }
      const p = perfis.get(id); out[id] = { id, name: (p && p.nome) || '', email: (p && p.email) || '' };
    }));
    return out;
  }
  const USER = Object.freeze({
    id: async () => conta && conta.uid,
    me: async () => ({ id: conta && conta.uid, name: conta ? conta.nome : '', email: conta ? conta.email : '' }),
    isOwner: async () => !!conta && conta.papel === 'admin',
    canEdit: async () => podeEditar(),
    can: async n => (n === 'data.write' ? podeEditar() : null),
    profiles: perfisDe,
    search: async q => {
      const s = await fs.collection('usuarios').get().catch(() => null); if (!s) return [];
      const t = String(q || '').toLowerCase();
      return s.docs.map(d => ({ id: d.id, name: d.data().nome || '', email: d.data().email || '' })).filter(p => !t || (p.name + ' ' + p.email).toLowerCase().includes(t));
    }
  });

  /* ---------- anexos (no Firestore, em partes de até ~700 KB) ---------- */
  const PARTE = 700000;
  const novoId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const b64DeBlob = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = no; r.readAsDataURL(b); });
  async function lerAsset(id) {
    const ref = fs.collection('_assets').doc(String(id));
    const m = await ref.get(); if (!m.exists) throw mapErr({ code: 'not-found', message: 'Anexo não encontrado' });
    const meta = m.data(); let b64 = '';
    for (let i = 0; i < (meta.n || 0); i++) { const p = await ref.collection('partes').doc('p' + i).get(); b64 += p.exists ? p.data().b64 : ''; }
    const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: meta.contentType || 'application/octet-stream' });
  }
  const ASSETS = Object.freeze({
    upload: async (blob, opts) => {
      if (!podeEditar()) throw mapErr({ code: 'permission-denied', message: 'Só quem edita pode anexar' });
      if (blob.size > 20 * 1024 * 1024) throw mapErr({ code: 'invalid-argument', message: 'Arquivo acima de 20 MB' });
      const id = novoId(), b64 = await b64DeBlob(blob), n = Math.ceil(b64.length / PARTE) || 1;
      const ref = fs.collection('_assets').doc(id);
      for (let i = 0; i < n; i++) await ref.collection('partes').doc('p' + i).set({ b64: b64.slice(i * PARTE, (i + 1) * PARTE) });
      const meta = { contentType: blob.type || 'application/octet-stream', sizeBytes: blob.size, n, nome: (opts && opts.name) || blob.name || '', criadoEm: new Date().toISOString(), por: conta && conta.uid };
      await ref.set(meta);
      return { id, url: '/_blob/' + id, sizeBytes: blob.size, contentType: meta.contentType };
    },
    list: async () => {
      const s = await fs.collection('_assets').get();
      const assets = s.docs.map(d => ({ id: d.id, url: '/_blob/' + d.id, sizeBytes: d.data().sizeBytes, contentType: d.data().contentType, name: d.data().nome }));
      return { assets, usage: { bytes: assets.reduce((t, a) => t + (a.sizeBytes || 0), 0) } };
    },
    delete: async id => {
      if (!podeEditar()) throw mapErr({ code: 'permission-denied' });
      const ref = fs.collection('_assets').doc(String(id)); const m = await ref.get();
      for (let i = 0; i < ((m.exists && m.data().n) || 0); i++) await ref.collection('partes').doc('p' + i).delete();
      await ref.delete();
    }
  });
  // o painel abre anexos pelo endereço "/_blob/<id>": aqui esse endereço é lido do Firestore
  const fetchOrig = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const m = /\/_blob\/([A-Za-z0-9_-]+)/.exec(url);
    if (m) { await pronto; const b = await lerAsset(m[1]); return new Response(b, { status: 200, headers: { 'Content-Type': b.type } }); }
    return fetchOrig(input, init);
  };
  document.addEventListener('click', async e => {
    const a = e.target.closest && e.target.closest('a[href*="/_blob/"]'); if (!a) return;
    e.preventDefault();
    const m = /\/_blob\/([A-Za-z0-9_-]+)/.exec(a.getAttribute('href')); if (!m) return;
    const w = window.open('', '_blank');
    try { const b = await lerAsset(m[1]); const u = URL.createObjectURL(b); if (w) w.location = u; else location.href = u; setTimeout(() => URL.revokeObjectURL(u), 60000); }
    catch (err) { if (w) w.close(); alert('Não consegui abrir o anexo.'); }
  }, true);

  /* ---------- downloads ---------- */
  const DOWNLOADS = Object.freeze({
    save: async ({ filename, data }) => {
      const blob = data instanceof Blob ? data : new Blob([data], { type: typeof data === 'string' ? 'text/plain;charset=utf-8' : 'application/octet-stream' });
      const u = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = u; a.download = filename || 'arquivo'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30000);
      return { ok: true };
    }
  });

  /* ---------- window.claude ---------- */
  const caps = {
    db: async () => { await pronto; return DB; },
    user: async () => { await pronto; return USER; },
    assets: async () => { await pronto; return podeEditar() ? ASSETS : null; },
    downloads: async () => DOWNLOADS,
    mcp: async () => null
  };
  const memo = new Map();
  window.claude = Object.freeze({
    use: name => { if (!memo.has(name)) memo.set(name, caps[name] ? caps[name]() : Promise.resolve(null)); return memo.get(name); }
  });
})();
