// Porta do site: login com Google, nível de acesso e carga dos dados.
// Quem decide o que cada nível lê são as regras do Firestore (sistema/site/firestore.rules);
// este arquivo só mostra o que o servidor entregou.

const SDK = 'https://www.gstatic.com/firebasejs/12.0.0/';
const NIVEIS = { visitante: 'Bloqueado', basico: 'Básico (só a landing page)', completo: 'Completo', admin: 'Administrador' };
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
function fechado({ titulo, texto, logado = false, espera = null } = {}) {
  document.body.classList.remove('carregando', 'aberto');
  // Quem entrou e espera liberação vê a mesma landing page, com o nome e a situação do pedido.
  $('portaEspera').hidden = !espera;
  if (espera) {
    $('esperaNome').textContent = espera.nome ? espera.nome.split(' ')[0] : '';
    $('esperaEmail').textContent = espera.email;
    if (espera.foto) $('esperaFoto').src = espera.foto;
    $('esperaFoto').hidden = !espera.foto;
  }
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

async function carregar(ler, nivel) {
  const meta = await ler('basico', 'meta');
  const [grade, capas] = await Promise.all([
    blocos(ler, 'basico', 'grade', meta.grade, meta.versao),
    blocos(ler, 'basico', 'capas', meta.capas, meta.versao),
  ]);
  const itens = grade.flatMap(g => g.itens), capa = Object.assign({}, ...capas);
  const m = await ler('completo', 'meta');
  const detalhes = Object.assign({}, ...await blocos(ler, 'completo', 'detalhes', m.detalhes, m.versao));
  for (const i of itens) {
    const d = detalhes[i.id] || {};
    const temVideo = i.tem_video; delete i.tem_video;
    Object.assign(i, d, {
      arquivos: { video: d.video || null, tem_video: temVideo, capa: capa[i.id] ? 'data:image/jpeg;base64,' + capa[i.id] : null, quadros: null, audio: null, partes: [] },
    });
    delete i.video;
  }
  return { taxonomia: grade[0].taxonomia, itens };
}

function abrir(dados, nivel, quem) {
  window.CODEX = dados; window.CODEX_SITE = true; window.CODEX_NIVEL = nivel;
  const app = document.createElement('script');
  app.textContent = $('codex-app').textContent;
  document.body.append(app);
  $('contaNome').textContent = quem.nome || quem.email;
  $('contaNivel').textContent = nivel === 'admin' ? 'Acesso de administrador' : 'Acesso completo';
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
    const lista = (await listar()).sort((a, b) => (a.nivel === 'basico' ? 0 : 1) - (b.nivel === 'basico' ? 0 : 1) || (b.ultimo || 0) - (a.ultimo || 0));
    const espera = lista.filter(u => u.nivel === 'basico').length;
    $('usuariosResumo').textContent = `${lista.length} ${lista.length === 1 ? 'pessoa entrou' : 'pessoas entraram'}` + (espera ? `, ${espera} esperando liberação.` : '.');
    ul.replaceChildren(...lista.map(u => {
      const li = document.createElement('li'), quem = document.createElement('div'), nome = document.createElement('b'), dados = document.createElement('small'), sel = document.createElement('select');
      nome.textContent = u.nome || u.email;
      dados.textContent = `${u.email} · último acesso ${quando(u.ultimo)}`;
      quem.append(nome, dados);
      sel.setAttribute('aria-label', 'Nível de ' + (u.nome || u.email));
      for (const [v, t] of Object.entries(NIVEIS)) sel.append(new Option(t, v, false, v === u.nivel));
      sel.disabled = u.id === euId;   // ninguém tira o próprio acesso de administrador por engano
      sel.addEventListener('change', async () => {
        sel.disabled = true;
        try { await mudar(u.id, sel.value); u.nivel = sel.value; li.classList.toggle('novo', u.nivel === 'basico'); }
        catch { sel.value = u.nivel; $('usuariosResumo').textContent = 'Não foi possível mudar o nível. Tente de novo.'; }
        sel.disabled = false;
      });
      li.classList.toggle('novo', u.nivel === 'basico');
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
  if (demo === 'basico') return fechado({ logado: true, espera: quem });
  abrir(await carregar(ler, demo), demo, quem);
  $('sair').addEventListener('click', () => { location.search = ''; });
  if (demo === 'admin') {
    const lista = [
      { id: 'eu', nome: 'Demonstração', email: 'demo@exemplo.com', nivel: 'admin', ultimo: Date.now() },
      { id: 'a', nome: 'Pessoa Nova', email: 'nova@exemplo.com', nivel: 'basico', ultimo: Date.now() - 864e5 },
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
      if (nivel === 'basico') {
        await guarda.limpar();
        return fechado({ logado: true, espera: { nome: u.displayName, email: u.email, foto: u.photoURL } });
      }
      if (!['completo', 'admin'].includes(nivel)) {
        await guarda.limpar();
        return fechado({ titulo: 'Sua conta está sem acesso', texto: `${u.email} entrou, mas o acesso foi bloqueado. Fale com quem administra o Codex.`, logado: true });
      }
      ocupado('Carregando as referências…');
      const dados = await carregar(ler, nivel);
      aberto = true;
      abrir(dados, nivel, { nome: u.displayName, email: u.email, foto: u.photoURL });
      if (nivel === 'admin') telaUsuarios(
        async () => (await F.getDocs(F.collection(db, 'usuarios'))).docs.map(d => ({ id: d.id, ...d.data(), ultimo: d.data().ultimo_acesso?.toMillis() })),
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
