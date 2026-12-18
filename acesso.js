// Porta do site: login com Google, nível de acesso e carga dos dados.
// Quem decide o que cada nível lê são as regras do Firestore (sistema/site/firestore.rules);
// este arquivo só mostra o que o servidor entregou.

const SDK = 'https://www.gstatic.com/firebasejs/12.0.0/';
const NIVEIS = { visitante: 'Bloqueado', basico: 'Básico (demonstração)', completo: 'Completo', admin: 'Administrador' };
const $ = id => document.getElementById(id);
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
// Só no computador de quem desenvolve: ?demo=basico|completo|admin lê os dados de _demo/, sem login.
const demo = local ? new URLSearchParams(location.search).get('demo') : null;

/* ---------- Guarda local: os blocos só são baixados de novo quando a versão muda ---------- */
const guarda = {
  db: null,
  async abrir() {
    if (this.db) return this.db;
    return this.db = await new Promise((ok, erro) => {
      const p = indexedDB.open('codex-site', 1);
      p.onupgradeneeded = () => p.result.createObjectStore('partes');
      p.onsuccess = () => ok(p.result); p.onerror = () => erro(p.error);
    });
  },
  async ler(chave) {
    try {
      const db = await this.abrir();
      return await new Promise(ok => { const r = db.transaction('partes').objectStore('partes').get(chave); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
    } catch { return null; }
  },
  async gravar(chave, valor) {
    try { const db = await this.abrir(); db.transaction('partes', 'readwrite').objectStore('partes').put(valor, chave); } catch {}
  },
  async limpar() {
    try { const db = await this.abrir(); db.transaction('partes', 'readwrite').objectStore('partes').clear(); } catch {}
  },
};

/* ---------- Tela ---------- */
function aviso(titulo, texto) {
  const p = $('portaAviso');
  p.hidden = !titulo && !texto;
  p.replaceChildren(...(titulo ? [Object.assign(document.createElement('strong'), { textContent: titulo })] : []), texto || '');
}
function fechado({ titulo, texto, logado = false } = {}) {
  document.body.classList.remove('carregando', 'aberto');
  $('entrar').hidden = logado; $('sairPorta').hidden = !logado;
  aviso(titulo, texto);
}
function ocupado(texto) {
  document.body.classList.remove('carregando');
  $('entrar').hidden = true; $('sairPorta').hidden = true;
  aviso('', texto);
}

/* ---------- Dados ---------- */
// ler(colecao, nome) devolve o conteúdo de um documento, do Firebase ou da pasta de demonstração.
async function blocos(ler, colecao, prefixo, quantos, versao) {
  return Promise.all(Array.from({ length: quantos }, async (_, n) => {
    const chave = `${colecao}/${prefixo}-${n}`;
    const tem = await guarda.ler(chave);
    if (tem?.versao === versao) return JSON.parse(tem.json);
    const json = (await ler(colecao, `${prefixo}-${n}`)).json;
    guarda.gravar(chave, { versao, json });
    return JSON.parse(json);
  }));
}

// O básico lê só a coleção "demo" (uma amostra de referências, completas); os outros leem o banco inteiro.
async function carregar(ler, nivel) {
  const amostra = nivel === 'basico', leve = amostra ? 'demo' : 'basico', pesado = amostra ? 'demo' : 'completo';
  const meta = await ler(leve, 'meta');
  const [grade, capas] = await Promise.all([
    blocos(ler, leve, 'grade', meta.grade, meta.versao),
    blocos(ler, leve, 'capas', meta.capas, meta.versao),
  ]);
  const itens = grade.flatMap(g => g.itens), capa = Object.assign({}, ...capas);
  const m = amostra ? meta : await ler(pesado, 'meta');
  const detalhes = Object.assign({}, ...await blocos(ler, pesado, 'detalhes', m.detalhes, m.versao));
  for (const i of itens) {
    const d = detalhes[i.id] || {};
    const temVideo = i.tem_video; delete i.tem_video;
    Object.assign(i, d, {
      arquivos: { video: d.video || null, tem_video: temVideo, capa: capa[i.id] ? 'data:image/jpeg;base64,' + capa[i.id] : null, quadros: null, audio: null, partes: [] },
    });
    delete i.video;
  }
  return { taxonomia: grade[0].taxonomia, itens, total: meta.total || itens.length };
}

// Faixa no topo da demonstração: diz quanto falta ver e leva o pedido de liberação ao administrador.
function faixaDemo(dados, pedidoEm, pedir) {
  const faixa = document.createElement('div'), texto = document.createElement('p'), forte = document.createElement('strong'), botao = document.createElement('button');
  faixa.className = 'faixa-demo'; faixa.setAttribute('role', 'region'); faixa.setAttribute('aria-label', 'Demonstração');
  forte.textContent = `Demonstração: ${dados.itens.length} de ${dados.total.toLocaleString('pt-BR')} referências`;
  botao.type = 'button'; botao.className = 'pilula verde';
  const pedido = quando => {
    texto.replaceChildren(forte, `Pedido de liberação enviado em ${new Date(quando).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}. Quando for aceito, recarregue a página para ver o banco inteiro.`);
    botao.remove();
  };
  if (pedidoEm) pedido(pedidoEm);
  else {
    texto.replaceChildren(forte, 'Você está vendo uma amostra. Peça a liberação para abrir o banco inteiro.');
    botao.textContent = 'Pedir liberação';
    botao.addEventListener('click', async () => {
      botao.disabled = true;
      try { await pedir(); pedido(Date.now()); }
      catch { botao.disabled = false; botao.textContent = 'Não foi possível enviar. Tentar de novo'; }
    });
  }
  faixa.append(texto, botao);
  document.querySelector('main').prepend(faixa);
}

function abrir(dados, nivel, quem) {
  window.CODEX = dados; window.CODEX_SITE = true; window.CODEX_NIVEL = nivel;
  const app = document.createElement('script');
  app.textContent = $('codex-app').textContent;
  document.body.append(app);
  $('contaNome').textContent = quem.nome || quem.email;
  $('contaNivel').textContent = { admin: 'Acesso de administrador', completo: 'Acesso completo' }[nivel] || 'Demonstração';
  if (quem.foto) $('contaFoto').src = quem.foto; else $('contaFoto').hidden = true;
  $('conta').hidden = false;
  document.body.classList.remove('carregando');
  document.body.classList.add('aberto');
}

/* ---------- Tela de usuários (só administrador) ---------- */
function telaUsuarios(listar, mudar, euId) {
  const dlg = $('usuarios'), ul = $('usuariosLista');
  const quando = t => t ? new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'nunca';
  async function desenhar() {
    $('usuariosResumo').textContent = 'Carregando…';
    // Primeiro quem pediu liberação, depois o resto do básico, depois os demais.
    const pediu = u => u.nivel === 'basico' && !!u.pedido;
    const peso = u => pediu(u) ? 0 : u.nivel === 'basico' ? 1 : 2;
    const lista = (await listar()).sort((a, b) => peso(a) - peso(b) || (b.pedido || 0) - (a.pedido || 0) || (b.ultimo || 0) - (a.ultimo || 0));
    const pedidos = lista.filter(pediu).length;
    $('usuariosResumo').textContent = `${lista.length} ${lista.length === 1 ? 'pessoa entrou' : 'pessoas entraram'}`
      + (pedidos ? `, ${pedidos} ${pedidos === 1 ? 'pediu' : 'pediram'} liberação.` : '. Nenhum pedido de liberação em aberto.');
    ul.replaceChildren(...lista.map(u => {
      const li = document.createElement('li'), quem = document.createElement('div'), nome = document.createElement('b'), dados = document.createElement('small'), sel = document.createElement('select');
      nome.textContent = u.nome || u.email;
      dados.textContent = `${u.email} · último acesso ${quando(u.ultimo)}`;
      quem.append(nome, dados);
      if (pediu(u)) quem.append(Object.assign(document.createElement('em'), { textContent: `Pediu liberação em ${quando(u.pedido)}` }));
      sel.setAttribute('aria-label', 'Nível de ' + (u.nome || u.email));
      for (const [v, t] of Object.entries(NIVEIS)) sel.append(new Option(t, v, false, v === u.nivel));
      sel.disabled = u.id === euId;   // ninguém tira o próprio acesso de administrador por engano
      sel.addEventListener('change', async () => {
        sel.disabled = true;
        try { await mudar(u.id, sel.value); u.nivel = sel.value; li.classList.toggle('novo', pediu(u)); quem.querySelector('em')?.toggleAttribute('hidden', !pediu(u)); }
        catch { sel.value = u.nivel; $('usuariosResumo').textContent = 'Não foi possível mudar o nível. Tente de novo.'; }
        sel.disabled = false;
      });
      li.classList.toggle('novo', pediu(u));
      li.append(quem, sel);
      return li;
    }));
  }
  $('abrirUsuarios').hidden = false;
  $('abrirUsuarios').addEventListener('click', () => { dlg.showModal(); desenhar().catch(() => { $('usuariosResumo').textContent = 'Não foi possível carregar a lista.'; }); });
  $('fecharUsuarios').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}

/* ---------- Demonstração local ---------- */
async function modoDemo() {
  const ler = async (c, n) => (await fetch(`_demo/${c}/${n}.json`)).json();
  const quem = { nome: 'Demonstração', email: 'demo@exemplo.com' };
  $('sairPorta').addEventListener('click', () => { location.search = ''; });
  const dados = await carregar(ler, demo);
  abrir(dados, demo, quem);
  if (demo === 'basico') faixaDemo(dados, null, async () => {});
  $('sair').addEventListener('click', () => { location.search = ''; });
  if (demo === 'admin') {
    const lista = [
      { id: 'eu', nome: 'Demonstração', email: 'demo@exemplo.com', nivel: 'admin', ultimo: Date.now() },
      { id: 'a', nome: 'Pessoa Nova', email: 'nova@exemplo.com', nivel: 'basico', ultimo: Date.now() - 864e5, pedido: Date.now() - 864e5 },
      { id: 'c', nome: 'Só Olhando', email: 'olhando@exemplo.com', nivel: 'basico', ultimo: Date.now() - 2 * 864e5 },
      { id: 'b', nome: 'Pessoa Liberada', email: 'liberada@exemplo.com', nivel: 'completo', ultimo: Date.now() - 5 * 864e5 },
    ];
    telaUsuarios(async () => lista, async () => {}, 'eu');
  }
}

/* ---------- Firebase ---------- */
async function modoFirebase() {
  const cfg = window.CODEX_FIREBASE;
  if (!cfg) { fechado({ titulo: 'Acesso em breve', texto: 'O login ainda está sendo configurado.', logado: true }); $('sairPorta').hidden = true; return; }
  const [{ initializeApp }, A, F] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
  const app = initializeApp(cfg), auth = A.getAuth(app), db = F.getFirestore(app);
  const ler = async (c, n) => {
    const d = await F.getDoc(F.doc(db, c, n));
    if (!d.exists()) throw new Error(`Falta ${c}/${n}`);
    return d.data();
  };
  const sair = async () => { await guarda.limpar(); await A.signOut(auth); location.reload(); };
  $('sair').addEventListener('click', sair);
  $('sairPorta').addEventListener('click', sair);
  $('entrar').addEventListener('click', async () => {
    aviso();
    try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); }
    catch (e) {
      if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code))
        aviso('Não foi possível entrar', e.code === 'auth/popup-blocked' ? 'O navegador bloqueou a janela do Google. Libere pop-ups para este site e tente de novo.' : 'Tente de novo em instantes.');
    }
  });

  let aberto = false;
  A.onAuthStateChanged(auth, async u => {
    if (!u) { if (aberto) location.reload(); else { await guarda.limpar(); fechado(); } return; }
    if (aberto) return;
    ocupado('Conferindo seu acesso…');
    try {
      const ref = F.doc(db, 'usuarios', u.uid), atual = await F.getDoc(ref);
      const perfil = { nome: u.displayName || '', foto: u.photoURL || '', ultimo_acesso: F.serverTimestamp() };
      if (atual.exists()) await F.updateDoc(ref, perfil);
      else await F.setDoc(ref, { ...perfil, email: u.email, nivel: 'basico', criado_em: F.serverTimestamp() });
      const nivel = atual.exists() ? atual.data().nivel : 'basico';
      if (nivel === 'basico') await guarda.limpar();   // não guarda no aparelho nada além da amostra
      if (!['basico', 'completo', 'admin'].includes(nivel)) {
        await guarda.limpar();
        return fechado({ titulo: 'Sua conta está sem acesso', texto: `${u.email} entrou, mas o acesso foi bloqueado. Fale com quem administra o Codex.`, logado: true });
      }
      ocupado('Carregando as referências…');
      const dados = await carregar(ler, nivel);
      aberto = true;
      abrir(dados, nivel, { nome: u.displayName, email: u.email, foto: u.photoURL });
      if (nivel === 'basico') faixaDemo(dados, atual.exists() ? atual.data().pedido_em?.toMillis() : null,
        () => F.updateDoc(ref, { pedido_em: F.serverTimestamp() }));
      if (nivel === 'admin') telaUsuarios(
        async () => (await F.getDocs(F.collection(db, 'usuarios'))).docs.map(d => ({ id: d.id, ...d.data(), ultimo: d.data().ultimo_acesso?.toMillis(), pedido: d.data().pedido_em?.toMillis() })),
        (id, novo) => F.updateDoc(F.doc(db, 'usuarios', id), { nivel: novo }),
        u.uid);
    } catch (e) {
      console.error(e);
      await guarda.limpar();
      fechado({ titulo: 'Não foi possível carregar', texto: 'Tente de novo em instantes. Se continuar, fale com quem administra o Codex.', logado: true });
    }
  });
}

(demo && NIVEIS[demo] && demo !== 'visitante' ? modoDemo() : modoFirebase()).catch(e => {
  console.error(e);
  fechado({ titulo: 'Não foi possível abrir o site', texto: 'Recarregue a página.' });
});
