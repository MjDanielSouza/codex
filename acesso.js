// Porta do site: login com Google, níveis de acesso, carga dos dados, manual, sugestões, assinatura e painel.
// Quem decide o que cada nível lê e grava são as regras do Firestore (sistema/site/firestore.rules);
// este arquivo só mostra o que o servidor entregou.

const SDK = 'https://www.gstatic.com/firebasejs/12.0.0/';
const NIVEIS = { visitante: 'Visitante (landing e manual)', testador: 'Testador', basico: 'Básico (metade do banco)', completo: 'Completo', admin: 'Administrador' };
const ROTULO = { visitante: 'Visitante', testador: 'Testador', basico: 'Plano Básico', completo: 'Plano Completo', admin: 'Administrador' };
const COLECAO = { testador: 'plano-completo', basico: 'plano-basico', completo: 'plano-completo', admin: 'plano-completo' };
const PLANOS = { basico: 'Básico', completo: 'Completo' };
const ESTADOS = { pending: 'Aguardando pagamento', paid: 'Pago', expired: 'Expirada', canceled: 'Cancelada' };
const SITUACOES = { novo: 'Novo', analise: 'Em análise', resolvido: 'Resolvido', arquivado: 'Arquivado' };
const TIPOS = { sugestao: 'Sugestão', melhoria: 'Melhoria', bug: 'Bug', duvida: 'Dúvida' };
const PRIORIDADES = { '': '', baixa: 'Prioridade baixa', media: 'Prioridade média', alta: 'Prioridade alta' };
const DIA = 864e5, MES = 30 * DIA;
const SEM_VENDA = { venda: false, precos: { basico: 0, completo: 0 } };
// Servidor do provedor de Pix (publicacao/pagamentos.json). Sem ele, o Pix sai da chave cadastrada no painel e a conferência é manual.
const PAGAMENTOS = window.CODEX_PAGAMENTOS || null;

const $ = id => document.getElementById(id);
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
// Só no computador de quem desenvolve: ?demo=visitante|testador|basico|completo|admin usa dados de _demo/, sem login.
const demo = local ? new URLSearchParams(location.search).get('demo') : null;
const S = { sv: null, u: null, cfg: SEM_VENDA, nivel: null, aberto: false };

function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos.filter(f => f != null && f !== false));
  return e;
}
const dia = t => t ? new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'nunca';
const reais = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Cobrança pendente há mais de um dia conta como expirada.
const estado = a => a.status === 'pending' && a.criado && Date.now() - a.criado > DIA ? 'expired' : a.status;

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

/* ---------- Landing page ---------- */
function aviso(titulo, texto) {
  const p = $('portaAviso');
  p.hidden = !titulo && !texto;
  p.replaceChildren(...(titulo ? [el('strong', { textContent: titulo })] : []), texto || '');
}
function ocupado(texto) {
  document.body.classList.remove('carregando');
  for (const id of ['entrar', 'assinarPorta', 'pedirPorta', 'sairPorta']) $(id).hidden = true;
  aviso('', texto);
}
// Landing page para quem não entrou (u nulo) e para o visitante logado.
function fechado({ titulo, texto } = {}) {
  const u = S.u, venda = S.cfg.venda;
  document.body.classList.remove('carregando', 'aberto');
  $('entrar').hidden = !!u; $('sairPorta').hidden = !u; $('portaSugerir').hidden = !u;
  $('assinarPorta').hidden = !u || !venda;
  $('pedirPorta').hidden = !u || !!u.pedido;
  for (const b of document.querySelectorAll('[data-plano]')) b.hidden = !u || !venda;
  if (u && !titulo) {
    titulo = `Você entrou como ${u.email}`;
    texto = u.vencido ? `Sua assinatura venceu em ${dia(u.ate)}. ${venda ? 'Renove em "Assinar" para voltar a ver o banco.' : 'Fale com quem administra o Codex para renovar.'}`
      : u.pedido ? `Pedido de acesso enviado em ${dia(u.pedido)}. Quando for aceito, recarregue a página.`
      : venda ? 'Sua conta ainda não tem plano. Assine para abrir o banco, ou peça um acesso de testador.'
      : 'Nesta fase o acesso é por convite. Peça o seu e aguarde a liberação.';
  }
  aviso(titulo, texto);
}
function planos() {
  const { venda, precos } = S.cfg;
  $('precoBasico').textContent = venda && precos.basico ? `${reais(precos.basico)} por mês` : '';
  $('precoCompleto').textContent = venda && precos.completo ? `${reais(precos.completo)} por mês` : '';
  $('planosAviso').textContent = venda ? 'Pagamento mensal por Pix. O acesso vale 30 dias e não renova sozinho.'
    : 'A venda ainda não está aberta. Nesta fase o acesso é por convite: entre com Google e peça o seu.';
}

/* ---------- Dados ---------- */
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
// Cada plano tem a sua coleção, completa: plano-basico (metade do banco) e plano-completo (tudo).
async function carregar(ler, colecao) {
  const meta = await ler(colecao, 'meta');
  const [grade, capas, det] = await Promise.all(['grade', 'capas', 'detalhes'].map(p => blocos(ler, colecao, p, meta[p], meta.versao)));
  const itens = grade.flatMap(g => g.itens), capa = Object.assign({}, ...capas), detalhes = Object.assign({}, ...det);
  for (const i of itens) {
    const d = detalhes[i.id] || {};
    const temVideo = i.tem_video; delete i.tem_video;
    Object.assign(i, d, {
      arquivos: { video: d.video || null, direto: d.video_direto || null, tem_video: temVideo, capa: capa[i.id] ? 'data:image/jpeg;base64,' + capa[i.id] : null, quadros: null, audio: null, partes: [] },
    });
    delete i.video; delete i.video_direto;
  }
  return { taxonomia: grade[0].taxonomia, itens, total: meta.total || itens.length };
}

function faixa(titulo, texto, botao) {
  document.querySelector('main').prepend(el('div', { className: 'faixa', role: 'region', ariaLabel: titulo }, el('p', {}, el('strong', { textContent: titulo }), texto), botao));
}
function abrir(dados) {
  const u = S.u, nivel = S.nivel;
  window.CODEX = dados; window.CODEX_SITE = true; window.CODEX_NIVEL = nivel;
  document.body.append(el('script', { textContent: $('codex-app').textContent }));
  $('contaNome').textContent = u.nome || u.email;
  $('contaNivel').textContent = ROTULO[nivel] + (u.ate && PLANOS[nivel] ? ` até ${dia(u.ate)}` : '');
  if (u.foto) $('contaFoto').src = u.foto; else $('contaFoto').hidden = true;
  $('abrirAssinatura').hidden = !PLANOS[nivel];
  $('abrirPainel').hidden = nivel !== 'admin';
  $('conta').hidden = false;
  if (nivel === 'testador') {
    $('abrirSugestoes').classList.add('verde');
    faixa('Você é testador', 'Achou um erro, uma dúvida ou uma ideia? Mande na hora: é isso que melhora o Codex.',
      el('button', { type: 'button', className: 'pilula verde', textContent: 'Enviar dica ou sugestão', onclick: () => abrirFolha('sugestoes') }));
  }
  if (nivel === 'basico') faixa(`Plano Básico: ${dados.itens.length} de ${dados.total.toLocaleString('pt-BR')} referências`, 'O plano Completo abre o banco inteiro.',
    S.cfg.venda ? el('button', { type: 'button', className: 'pilula verde', textContent: 'Conhecer o Completo', onclick: () => abrirFolha('assinatura') }) : null);
  document.body.classList.remove('carregando');
  document.body.classList.add('aberto');
  S.aberto = true;
}

/* ---------- Folhas (manual, sugestões, assinatura, painel) ---------- */
const AO_ABRIR = { sugestoes: prepararSugestao, assinatura: () => desenharAssinatura(), painel: () => aba(S.aba || 'usuarios') };
function abrirFolha(id, extra) {
  const d = $(id);
  if (!d || d.open) return;
  const origem = ondeEstou();
  d.showModal();
  AO_ABRIR[id]?.(extra ?? origem);
}
// A tela em que a pessoa estava, para o administrador saber de onde veio a sugestão.
function ondeEstou() {
  const folha = document.querySelector('dialog.folha[open] h2')?.textContent;
  if (folha) return folha;
  const detalhe = document.querySelector('dialog[open]:not(.folha)');
  if (detalhe) return 'Detalhe: ' + (detalhe.querySelector('h1, h2')?.textContent.trim() || 'referência');
  if (!S.aberto) return 'Landing page';
  const titulo = document.querySelector('main h1, main h2')?.textContent.trim().replace(/\s+/g, ' ');
  const busca = document.querySelector('.busca input')?.value.trim();
  return 'Banco: ' + (titulo || 'referências') + (busca ? `, busca "${busca}"` : '');
}
function ligar() {
  document.addEventListener('click', e => {
    const abre = e.target.closest('[data-abre]'), fecha = e.target.closest('[data-fecha]'), plano = e.target.closest('[data-plano]');
    if (abre) abrirFolha(abre.dataset.abre);
    else if (plano) abrirFolha('assinatura', plano.dataset.plano);
    else if (fecha) fecha.closest('dialog').close();
    else if (e.target.matches('dialog.folha')) e.target.close();   // clique fora da folha
  });
  $('painelAbas').addEventListener('click', e => { const b = e.target.closest('[data-aba]'); if (b) aba(b.dataset.aba); });
  $('pedirPorta').addEventListener('click', async () => {
    $('pedirPorta').disabled = true;
    try { await S.sv.pedirAcesso(); S.u.pedido = Date.now(); fechado(); }
    catch { aviso('Não foi possível enviar o pedido', 'Tente de novo em instantes.'); }
    $('pedirPorta').disabled = false;
  });
  $('sugestaoForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, botao = f.querySelector('[type=submit]'), d = Object.fromEntries(new FormData(f));
    botao.disabled = true;
    try {
      await S.sv.sugerir({ tipo: d.tipo, prioridade: d.prioridade, area: d.area.trim(), descricao: d.descricao.trim() });
      f.descricao.value = '';
      $('sugestaoAviso').textContent = 'Recebido. Obrigado, isso ajuda a melhorar o Codex.';
    } catch { $('sugestaoAviso').textContent = 'Não foi possível enviar. Tente de novo em instantes.'; }
    botao.disabled = false;
  });
  if (location.hash === '#manual') abrirFolha('manual');
}
function prepararSugestao(origem) {
  const f = $('sugestaoForm'), logado = !!S.u;
  f.area.value = String(origem || '').slice(0, 200);
  $('sugestaoAviso').textContent = logado ? '' : 'Entre com Google para enviar.';
  f.querySelector('[type=submit]').disabled = !logado;
}

/* ---------- Assinatura ---------- */
// Código "copia e cola" de um Pix estático (padrão BR Code do Banco Central), com o valor e a identificação da cobrança.
function pixCopiaECola({ chave, nome, cidade }, valor, txid) {
  const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const limpo = (t, n) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, n).toUpperCase();
  const p = campo('00', '01') + campo('26', campo('00', 'br.gov.bcb.pix') + campo('01', chave.trim()))
    + campo('52', '0000') + campo('53', '986') + campo('54', Number(valor).toFixed(2)) + campo('58', 'BR')
    + campo('59', limpo(nome, 25) || 'CODEX') + campo('60', limpo(cidade, 15) || 'BRASIL')
    + campo('62', campo('05', txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***')) + '6304';
  let crc = 0xFFFF;
  for (const c of p) {
    crc ^= c.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
    crc &= 0xFFFF;
  }
  return p + crc.toString(16).toUpperCase().padStart(4, '0');
}
async function codigoPix(a) {
  if (a.pix_copia_e_cola) return a.pix_copia_e_cola;
  if (PAGAMENTOS?.url) {
    const r = await fetch(PAGAMENTOS.url.replace(/\/$/, '') + '/cobranca', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await S.sv.token() }, body: JSON.stringify({ assinatura: a.id }),
    });
    if (!r.ok) throw new Error('O provedor de Pix recusou a cobrança');
    return (await r.json()).copia_e_cola;
  }
  const pix = await S.sv.pix();
  return pix?.chave ? pixCopiaECola(pix, a.valor, a.id) : null;
}
async function qr(texto) {
  if (!window.qrcode) await new Promise((ok, erro) => document.head.append(el('script', { src: 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js', onload: ok, onerror: erro })));
  const q = window.qrcode(0, 'M'); q.addData(texto); q.make();
  return q.createSvgTag({ scalable: true, margin: 0 });
}
async function desenharAssinatura(planoPedido) {
  const corpo = $('assinaturaCorpo'), u = S.u;
  if (!u) return corpo.replaceChildren(el('p', { textContent: 'Entre com Google para assinar.' }));
  corpo.replaceChildren(el('p', { textContent: 'Carregando…' }));
  let lista;
  try { lista = (await S.sv.minhasAssinaturas()).sort((a, b) => (b.criado || 0) - (a.criado || 0)); }
  catch { return corpo.replaceChildren(el('p', { textContent: 'Não foi possível carregar a assinatura. Tente de novo em instantes.' })); }
  const ativo = PLANOS[u.nivel] && !u.vencido;
  const situacao = el('div', { className: 'situacao' },
    el('strong', { textContent: ativo ? ROTULO[u.nivel] : u.vencido ? 'Assinatura vencida' : PLANOS[u.nivel] || u.nivel === 'visitante' ? 'Sem assinatura ativa' : ROTULO[u.nivel] }),
    el('span', { textContent: ativo ? (u.ate ? `Válido até ${dia(u.ate)}. Não renova sozinho: gere um novo Pix perto do vencimento.` : 'Sem data de vencimento.')
      : u.vencido ? `Venceu em ${dia(u.ate)}.` : PLANOS[u.nivel] || u.nivel === 'visitante' ? 'Escolha um plano para abrir o banco.' : 'Seu acesso não depende de assinatura.' }));
  const partes = [situacao];
  const pendente = lista.find(a => estado(a) === 'pending');
  if (pendente) partes.push(await blocoPix(pendente));
  else if (S.cfg.venda) {
    const assinar = async (plano, botao) => {
      botao.disabled = true;
      try { await S.sv.assinar(plano, S.cfg.precos[plano]); await desenharAssinatura(); }
      catch (e) { console.error(e); botao.disabled = false; botao.lastChild.textContent = 'Não foi possível gerar. Tentar de novo'; }
    };
    partes.push(el('h3', { textContent: ativo ? 'Renovar ou trocar de plano' : 'Escolha o plano' }), el('div', { className: 'escolhas' },
      ...Object.keys(PLANOS).filter(p => S.cfg.precos[p] > 0).map(p => {
        const b = el('button', { type: 'button', className: 'pilula' + (p === (planoPedido in PLANOS ? planoPedido : 'completo') ? ' verde' : '') },
          el('span', { textContent: (ativo && u.nivel === p ? 'Renovar o ' : 'Assinar o ') + PLANOS[p] }), el('span', { textContent: `${reais(S.cfg.precos[p])} por mês` }));
        b.addEventListener('click', () => assinar(p, b));
        return b;
      })));
  } else partes.push(el('p', { textContent: 'A venda está fechada nesta fase. O acesso é liberado por quem administra o Codex.' }));
  const antigas = lista.filter(a => a !== pendente);
  if (antigas.length) partes.push(el('h3', { textContent: 'Histórico' }), el('ul', { className: 'lista' }, ...antigas.map(a => el('li', {},
    el('div', {}, el('b', { textContent: `${PLANOS[a.plano]} · ${reais(a.valor)}` }), el('small', { textContent: `${ESTADOS[estado(a)]} · gerada em ${dia(a.criado)}` + (a.fim ? ` · válida até ${dia(a.fim)}` : '') }))))));
  corpo.replaceChildren(...partes);
}
async function blocoPix(a) {
  const bloco = el('div', { className: 'pix' }, el('strong', { textContent: `${PLANOS[a.plano]} · ${reais(a.valor)}` }));
  let codigo = null;
  try { codigo = await codigoPix(a); } catch (e) { console.error(e); }
  if (!codigo) {
    bloco.append(el('p', { textContent: 'A cobrança foi registrada, mas o Pix ainda está sendo configurado. Fale com quem administra o Codex.' }));
  } else {
    const caixa = el('div', { className: 'qr', role: 'img', ariaLabel: 'QR Code do Pix' });
    qr(codigo).then(svg => { caixa.innerHTML = svg; }).catch(() => caixa.remove());
    const texto = el('textarea', { readOnly: true, value: codigo, ariaLabel: 'Pix copia e cola' });
    const copiar = el('button', { type: 'button', className: 'pilula verde', textContent: 'Copiar código Pix' });
    copiar.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(codigo); } catch { texto.select(); document.execCommand('copy'); }
      copiar.textContent = 'Copiado';
    });
    bloco.append(caixa, el('p', { textContent: 'Aponte a câmera do app do banco para o QR Code, ou copie o código.' }), texto);
    // Com o provedor ligado, o pagamento é confirmado sozinho: a tela confere a cobrança e abre o banco quando ela vira paga.
    const automatico = !!PAGAMENTOS?.url;
    const nota = el('p', { role: 'status', textContent: automatico ? 'Depois de pagar, o acesso abre sozinho em alguns segundos.'
      : a.avisou ? 'Aviso enviado. Assim que o pagamento for confirmado, recarregue a página.' : 'Depois de pagar, toque em "Já paguei".' });
    const conferir = async () => {
      const atual = (await S.sv.minhasAssinaturas()).find(x => x.id === a.id);
      if (!atual || estado(atual) !== 'paid') return false;
      nota.textContent = 'Pagamento confirmado. Abrindo o banco…';
      setTimeout(() => location.reload(), 1500);
      return true;
    };
    const paguei = el('button', { type: 'button', className: 'pilula', textContent: !automatico && a.avisou ? 'Aviso enviado' : 'Já paguei', disabled: !automatico && !!a.avisou });
    paguei.addEventListener('click', async () => {
      paguei.disabled = true;
      try {
        if (await conferir()) return;
        if (automatico) { nota.textContent = 'O pagamento ainda não chegou. Pode levar até um minuto; esta tela confere sozinha.'; paguei.disabled = false; return; }
        await S.sv.avisar(a.id); paguei.textContent = 'Aviso enviado'; nota.textContent = 'Avisamos o administrador. Assim que o pagamento for confirmado, recarregue a página.';
      } catch { paguei.disabled = false; nota.textContent = 'Não foi possível conferir agora. Tente de novo em instantes.'; }
    });
    if (automatico) {
      const vigia = setInterval(async () => {
        if (!bloco.isConnected || !$('assinatura').open) return clearInterval(vigia);
        try { if (await conferir()) clearInterval(vigia); } catch {}
      }, 5000);
    }
    bloco.append(el('div', { className: 'acoes' }, copiar, paguei), nota);
  }
  const cancelar = el('button', { type: 'button', className: 'texto-botao', textContent: 'Cancelar esta cobrança' });
  cancelar.addEventListener('click', async () => { cancelar.disabled = true; try { await S.sv.cancelar(a.id); await desenharAssinatura(); } catch { cancelar.disabled = false; } });
  bloco.append(cancelar);
  return bloco;
}

/* ---------- Painel do administrador ---------- */
const resumo = t => { $('painelResumo').textContent = t; };
const lista = (itens, vazio) => itens.length ? el('ul', { className: 'lista' }, ...itens) : el('p', { className: 'vazio-lista', textContent: vazio });
const escolha = (opcoes, valor, rotulo) => { const s = el('select', { ariaLabel: rotulo }); for (const [v, t] of Object.entries(opcoes)) s.append(new Option(t, v, false, v === valor)); return s; };
async function aba(nome) {
  S.aba = nome;
  for (const b of $('painelAbas').children) b.setAttribute('aria-pressed', b.dataset.aba === nome);
  resumo('Carregando…'); $('painelCorpo').replaceChildren();
  try { await ABAS[nome](); }
  catch (e) { console.error(e); resumo('Não foi possível carregar. Tente de novo em instantes.'); }
}
const ABAS = {
  async usuarios() {
    const pediu = u => u.nivel === 'visitante' && !!u.pedido;
    const peso = u => pediu(u) ? 0 : u.nivel === 'visitante' ? 2 : 1;
    const todos = (await S.sv.usuarios()).sort((a, b) => peso(a) - peso(b) || (b.pedido || 0) - (a.pedido || 0) || (b.ultimo || 0) - (a.ultimo || 0));
    const pedidos = todos.filter(pediu).length;
    resumo(`${todos.length} ${todos.length === 1 ? 'pessoa entrou' : 'pessoas entraram'}` + (pedidos ? `, ${pedidos} ${pedidos === 1 ? 'pediu' : 'pediram'} acesso.` : '.')
      + ' Nível mudado aqui não tem vencimento; o de quem paga vence em 30 dias.');
    $('painelCorpo').replaceChildren(lista(todos.map(u => {
      const sel = escolha(NIVEIS, NIVEIS[u.nivel] ? u.nivel : 'visitante', 'Nível de ' + (u.nome || u.email));
      const prazo = () => PLANOS[u.nivel] ? (u.ate ? (u.ate < Date.now() ? ` · venceu em ${dia(u.ate)}` : ` · válido até ${dia(u.ate)}`) : ' · sem vencimento') : '';
      const dados = el('small', { textContent: `${u.email} · último acesso ${dia(u.ultimo)}${prazo()}` });
      const marca = el('em', { textContent: `Pediu acesso em ${dia(u.pedido)}`, hidden: !pediu(u) });
      const li = el('li', { className: pediu(u) ? 'novo' : '' }, el('div', {}, el('b', { textContent: u.nome || u.email }), dados, marca), sel);
      sel.disabled = u.id === S.u.id;   // ninguém tira o próprio acesso de administrador por engano
      sel.addEventListener('change', async () => {
        sel.disabled = true;
        try {
          await S.sv.mudarNivel(u.id, sel.value); u.nivel = sel.value; u.ate = null;
          dados.textContent = `${u.email} · último acesso ${dia(u.ultimo)}${prazo()}`; marca.hidden = !pediu(u); li.classList.toggle('novo', pediu(u));
        } catch { sel.value = u.nivel; resumo('Não foi possível mudar o nível. Tente de novo.'); }
        sel.disabled = false;
      });
      return li;
    }), 'Ninguém entrou ainda.'));
  },
  async pagamentos() {
    const ordem = a => estado(a) !== 'pending' ? 2 : a.avisou ? 0 : 1;
    const todas = (await S.sv.assinaturas()).sort((a, b) => ordem(a) - ordem(b) || (b.criado || 0) - (a.criado || 0));
    const abertas = todas.filter(a => estado(a) === 'pending'), avisos = abertas.filter(a => a.avisou).length;
    resumo(`${abertas.length} ${abertas.length === 1 ? 'cobrança aberta' : 'cobranças abertas'}` + (avisos ? `, ${avisos} com aviso de pagamento.` : '.')
      + ' Confira o Pix no extrato antes de confirmar: a confirmação libera o acesso por 30 dias.');
    $('painelCorpo').replaceChildren(lista(todas.map(a => {
      const e = estado(a), acoes = el('div', { className: 'acoes' });
      const li = el('li', { className: e === 'pending' && a.avisou ? 'novo' : '' },
        el('div', {}, el('b', { textContent: `${a.nome || a.email} · ${PLANOS[a.plano]} · ${reais(a.valor)}` }),
          el('small', { textContent: `${a.email} · gerada em ${dia(a.criado)} · ${ESTADOS[e]}` + (a.fim ? ` · válida até ${dia(a.fim)}` : '') + ` · cobrança ${a.id}` }),
          a.avisou && e === 'pending' ? el('em', { textContent: `Avisou que pagou em ${dia(a.avisou)}` }) : null), acoes);
      const agir = (texto, classe, acao) => {
        const b = el('button', { type: 'button', className: 'pilula ' + classe, textContent: texto });
        b.addEventListener('click', async () => { b.disabled = true; try { await acao(); await aba('pagamentos'); } catch (x) { console.error(x); b.disabled = false; resumo('Não foi possível concluir. Tente de novo.'); } });
        acoes.append(b);
      };
      if (e === 'pending' || e === 'expired') agir('Confirmar pagamento', 'verde', () => S.sv.confirmar(a));
      if (e === 'pending') agir('Cancelar', '', () => S.sv.cancelarAdmin(a.id));
      return li;
    }), 'Nenhuma cobrança gerada ainda.'));
  },
  async sugestoes() {
    const todas = (await S.sv.sugestoes()).sort((a, b) => (b.criado || 0) - (a.criado || 0));
    const fStatus = escolha({ abertas: 'Abertas', todas: 'Todas', ...SITUACOES }, S.fStatus || 'abertas', 'Filtrar por situação');
    const fTipo = escolha({ '': 'Todos os tipos', ...TIPOS }, S.fTipo || '', 'Filtrar por tipo');
    const fQuem = escolha({ '': 'De todos', testador: 'Só de testadores' }, S.fQuem || '', 'Filtrar por autor');
    const alvo = el('div');
    const desenhar = () => {
      S.fStatus = fStatus.value; S.fTipo = fTipo.value; S.fQuem = fQuem.value;
      const vistas = todas.filter(s => (fStatus.value === 'todas' || (fStatus.value === 'abertas' ? ['novo', 'analise'].includes(s.status) : s.status === fStatus.value))
        && (!fTipo.value || s.tipo === fTipo.value) && (!fQuem.value || s.nivel === fQuem.value));
      resumo(`${vistas.length} de ${todas.length} ${todas.length === 1 ? 'envio' : 'envios'}. A nota interna só aparece aqui.`);
      alvo.replaceChildren(lista(vistas.map(s => {
        const sel = escolha(SITUACOES, s.status, 'Situação');
        const nota = el('textarea', { value: s.nota || '', placeholder: 'Nota interna', rows: 1, maxLength: 1000, ariaLabel: 'Nota interna' });
        const salvar = async campos => { try { await S.sv.mudarSugestao(s.id, campos); Object.assign(s, campos); } catch { resumo('Não foi possível salvar. Tente de novo.'); } };
        sel.addEventListener('change', () => salvar({ status: sel.value }));
        nota.addEventListener('change', () => salvar({ nota: nota.value.trim() }));
        return el('li', { className: s.status === 'novo' ? 'novo' : '' },
          el('div', {}, el('b', {}, el('span', { className: 'etiqueta', textContent: TIPOS[s.tipo] || s.tipo }),
              s.nivel === 'testador' ? el('span', { className: 'etiqueta verde', textContent: 'Testador' }) : null,
              s.prioridade ? el('span', { className: 'etiqueta', textContent: PRIORIDADES[s.prioridade] }) : null),
            el('small', { textContent: `${s.nome || s.email} (${ROTULO[s.nivel] || s.nivel}) · ${s.email} · ${dia(s.criado)}` + (s.area ? ` · ${s.area}` : '') })),
          sel, el('p', { className: 'texto', textContent: s.descricao }), nota);
      }), 'Nada por aqui.'));
    };
    for (const f of [fStatus, fTipo, fQuem]) f.addEventListener('change', desenhar);
    $('painelCorpo').replaceChildren(el('div', { className: 'filtros' }, fStatus, fTipo, fQuem), alvo);
    desenhar();
  },
  async venda() {
    const site = await S.sv.config() || {}, pix = await S.sv.pix() || {};   // os dois documentos só existem depois do primeiro Salvar
    resumo('Com a venda desligada, a landing page não mostra preço nem botão de assinar; administrador e testadores continuam entrando.');
    const campo = (rotulo, props, classe = '') => el('label', { className: classe }, rotulo, el('input', props));
    const f = el('form', { className: 'campos' },
      el('label', { className: 'largo marca-caixa' }, el('input', { type: 'checkbox', name: 'venda', checked: !!site.venda }), 'Venda pública aberta'),
      campo('Básico, por mês (R$)', { name: 'basico', type: 'number', min: 0, step: '0.01', value: site.precos?.basico || '', inputMode: 'decimal' }),
      campo('Completo, por mês (R$)', { name: 'completo', type: 'number', min: 0, step: '0.01', value: site.precos?.completo || '', inputMode: 'decimal' }),
      campo('Chave Pix (celular no formato +5541999998888)', { name: 'chave', value: pix.chave || '', maxLength: 77, autocomplete: 'off' }, 'largo'),
      campo('Nome do recebedor', { name: 'nome', value: pix.nome || '', maxLength: 25, autocomplete: 'off' }),
      campo('Cidade do recebedor', { name: 'cidade', value: pix.cidade || '', maxLength: 15, autocomplete: 'off' }),
      el('p', { className: 'largo', textContent: PAGAMENTOS?.url ? 'Cobrança pelo provedor de Pix: a chave acima só é usada se o provedor falhar.'
        : 'Sem provedor ligado: o site gera o Pix com esta chave e você confirma cada pagamento na aba Pagamentos.' }),
      el('p', { className: 'largo', role: 'status' }),
      el('button', { type: 'submit', className: 'pilula verde largo', textContent: 'Salvar' }));
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f)), aviso = f.querySelector('[role=status]');
      const novo = { venda: f.venda.checked, precos: { basico: Number(d.basico) || 0, completo: Number(d.completo) || 0 } };
      if (novo.venda && !(novo.precos.basico > 0 && novo.precos.completo > 0)) return aviso.textContent = 'Para abrir a venda, preencha os dois preços.';
      if (novo.venda && !PAGAMENTOS?.url && !d.chave.trim()) return aviso.textContent = 'Para abrir a venda, preencha a chave Pix.';
      try {
        await S.sv.salvarConfig(novo, { chave: d.chave.trim(), nome: d.nome.trim(), cidade: d.cidade.trim() });
        S.cfg = novo; planos(); aviso.textContent = 'Salvo.';
      } catch { aviso.textContent = 'Não foi possível salvar. Tente de novo.'; }
    });
    $('painelCorpo').replaceChildren(f);
  },
};

/* ---------- Entrada: decide o que a pessoa vê ---------- */
async function iniciar(sv, u) {
  S.sv = sv; S.u = u;
  S.cfg = { ...SEM_VENDA, ...(await sv.config().catch(() => null) || {}) };
  planos();
  if (!u) { S.nivel = null; return fechado(); }
  u.vencido = !!(PLANOS[u.nivel] && u.ate && u.ate < Date.now());
  S.nivel = u.vencido || !COLECAO[u.nivel] ? 'visitante' : u.nivel;
  if (S.nivel === 'visitante') { await guarda.limpar(); return fechado(); }
  ocupado('Carregando as referências…');
  abrir(await carregar(sv.ler, COLECAO[S.nivel]));
}

/* ---------- Demonstração local ---------- */
async function modoDemo() {
  const eu = { id: 'eu', nome: 'Demonstração', email: 'demo@exemplo.com', foto: '', nivel: demo, ate: PLANOS[demo] ? Date.now() + 12 * DIA : null, pedido: null };
  const cfg = { venda: true, precos: { basico: 29.9, completo: 49.9 } }, pix = { chave: 'demo@exemplo.com', nome: 'Codex Demo', cidade: 'Curitiba' };
  const usuarios = [eu,
    { id: 'a', nome: 'Pessoa Nova', email: 'nova@exemplo.com', nivel: 'visitante', ultimo: Date.now() - DIA, pedido: Date.now() - DIA },
    { id: 'b', nome: 'Assinante', email: 'assina@exemplo.com', nivel: 'completo', ultimo: Date.now() - 5 * DIA, ate: Date.now() + 20 * DIA },
    { id: 'c', nome: 'Testadora', email: 'testa@exemplo.com', nivel: 'testador', ultimo: Date.now() - 2 * DIA }];
  const assinaturas = [
    { id: 'COB1demo', uid: 'a', nome: 'Pessoa Nova', email: 'nova@exemplo.com', plano: 'basico', valor: 29.9, status: 'pending', criado: Date.now() - 36e5, avisou: Date.now() - 18e5 },
    { id: 'COB0demo', uid: 'b', nome: 'Assinante', email: 'assina@exemplo.com', plano: 'completo', valor: 49.9, status: 'paid', criado: Date.now() - 10 * DIA, fim: Date.now() + 20 * DIA }];
  const sugestoes = [
    { id: 's1', nome: 'Testadora', email: 'testa@exemplo.com', nivel: 'testador', tipo: 'bug', prioridade: 'alta', area: 'Detalhe: Today Activity', descricao: 'O vídeo demora a aparecer no celular.', status: 'novo', criado: Date.now() - 36e5 },
    { id: 's2', nome: 'Assinante', email: 'assina@exemplo.com', nivel: 'completo', tipo: 'sugestao', prioridade: '', area: 'Banco: Todas as referências', descricao: 'Um filtro por duração ajudaria.', status: 'analise', nota: 'Avaliar junto com o filtro de formato.', criado: Date.now() - 3 * DIA }];
  const sair = () => { location.search = ''; };
  $('sair').addEventListener('click', sair); $('sairPorta').addEventListener('click', sair);
  await iniciar({
    ler: async (c, n) => (await fetch(`_demo/${c}/${n}.json`)).json(),
    config: async () => cfg, pix: async () => pix, token: async () => 'demo',
    salvarConfig: async (s, p) => { Object.assign(cfg, s); Object.assign(pix, p); },
    pedirAcesso: async () => {},
    sugerir: async d => { sugestoes.push({ id: 's' + Date.now(), nome: eu.nome, email: eu.email, nivel: eu.nivel, status: 'novo', criado: Date.now(), ...d }); },
    sugestoes: async () => sugestoes, mudarSugestao: async () => {},
    minhasAssinaturas: async () => assinaturas.filter(a => a.uid === 'eu'),
    assinar: async (plano, valor) => { assinaturas.push({ id: 'COB' + Date.now(), uid: 'eu', nome: eu.nome, email: eu.email, plano, valor, status: 'pending', criado: Date.now() }); },
    avisar: async id => { assinaturas.find(a => a.id === id).avisou = Date.now(); },
    cancelar: async id => { assinaturas.find(a => a.id === id).status = 'canceled'; },
    cancelarAdmin: async id => { assinaturas.find(a => a.id === id).status = 'canceled'; },
    assinaturas: async () => assinaturas,
    confirmar: async a => { Object.assign(a, { status: 'paid', fim: Date.now() + MES }); Object.assign(usuarios.find(u => u.id === a.uid) || {}, { nivel: a.plano, ate: a.fim }); },
    usuarios: async () => usuarios, mudarNivel: async () => {},
  }, eu);
}

/* ---------- Firebase ---------- */
async function modoFirebase() {
  const cfg = window.CODEX_FIREBASE;
  if (!cfg) { fechado({ titulo: 'Acesso em breve', texto: 'O login ainda está sendo configurado.' }); $('entrar').hidden = true; return; }
  const [{ initializeApp }, A, F] = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
  const app = initializeApp(cfg), auth = A.getAuth(app), db = F.getFirestore(app);
  const agora = F.serverTimestamp, ms = t => t?.toMillis?.() || null;
  const ler = async (c, n) => {
    const d = await F.getDoc(F.doc(db, c, n));
    if (!d.exists()) throw new Error(`Falta ${c}/${n}`);
    return d.data();
  };
  const cobranca = d => ({ id: d.id, ...d.data(), criado: ms(d.data().criado_em), avisou: ms(d.data().avisou_em), fim: ms(d.data().periodo_fim) });
  const servico = u => ({
    ler,
    token: () => u.getIdToken(),
    config: async () => (await F.getDoc(F.doc(db, 'config', 'site'))).data() || null,
    pix: async () => (await F.getDoc(F.doc(db, 'config', 'pix'))).data() || null,
    salvarConfig: async (site, pix) => { await F.setDoc(F.doc(db, 'config', 'site'), site); await F.setDoc(F.doc(db, 'config', 'pix'), pix); },
    pedirAcesso: () => F.updateDoc(F.doc(db, 'usuarios', u.uid), { pedido_em: agora() }),
    sugerir: d => F.addDoc(F.collection(db, 'feedbacks'), { ...d, uid: u.uid, email: u.email, nome: u.displayName || '', nivel: S.u.nivel, status: 'novo', criado_em: agora() }),
    sugestoes: async () => (await F.getDocs(F.collection(db, 'feedbacks'))).docs.map(d => ({ id: d.id, ...d.data(), criado: ms(d.data().criado_em) })),
    mudarSugestao: (id, campos) => F.updateDoc(F.doc(db, 'feedbacks', id), { ...campos, atualizado_em: agora() }),
    minhasAssinaturas: async () => (await F.getDocs(F.query(F.collection(db, 'assinaturas'), F.where('uid', '==', u.uid)))).docs.map(cobranca),
    assinar: (plano, valor) => F.addDoc(F.collection(db, 'assinaturas'), { uid: u.uid, email: u.email, nome: u.displayName || '', plano, valor, status: 'pending', criado_em: agora() }),
    avisar: id => F.updateDoc(F.doc(db, 'assinaturas', id), { avisou_em: agora() }),
    cancelar: id => F.updateDoc(F.doc(db, 'assinaturas', id), { status: 'canceled' }),
    cancelarAdmin: id => F.updateDoc(F.doc(db, 'assinaturas', id), { status: 'canceled' }),
    assinaturas: async () => (await F.getDocs(F.collection(db, 'assinaturas'))).docs.map(cobranca),
    // Confirma o pagamento e libera 30 dias. Renovação do mesmo plano ainda em dia soma ao prazo que restava.
    confirmar: async a => {
      const ref = F.doc(db, 'usuarios', a.uid), dono = (await F.getDoc(ref)).data() || {};
      const resto = dono.nivel === a.plano ? ms(dono.ate) || 0 : 0;
      const fim = F.Timestamp.fromMillis(Math.max(Date.now(), resto) + MES), lote = F.writeBatch(db);
      lote.update(F.doc(db, 'assinaturas', a.id), { status: 'paid', pago_em: agora(), periodo_fim: fim, origem: 'manual' });
      if (!['admin', 'testador'].includes(dono.nivel)) lote.update(ref, { nivel: a.plano, ate: fim });
      await lote.commit();
    },
    usuarios: async () => (await F.getDocs(F.collection(db, 'usuarios'))).docs.map(d => ({ id: d.id, ...d.data(), ultimo: ms(d.data().ultimo_acesso), pedido: ms(d.data().pedido_em), ate: ms(d.data().ate) })),
    mudarNivel: (id, nivel) => F.updateDoc(F.doc(db, 'usuarios', id), { nivel, ate: null }),
  });
  const anonimo = { config: async () => (await F.getDoc(F.doc(db, 'config', 'site'))).data() || null };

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

  A.onAuthStateChanged(auth, async u => {
    if (!u) { if (S.aberto) location.reload(); else { await guarda.limpar(); await iniciar(anonimo, null); } return; }
    if (S.aberto) return;
    ocupado('Conferindo seu acesso…');
    try {
      const ref = F.doc(db, 'usuarios', u.uid), atual = await F.getDoc(ref);
      const perfil = { nome: u.displayName || '', foto: u.photoURL || '', ultimo_acesso: agora() };
      if (atual.exists()) await F.updateDoc(ref, perfil);
      else await F.setDoc(ref, { ...perfil, email: u.email, nivel: 'visitante', criado_em: agora() });
      const d = atual.exists() ? atual.data() : { nivel: 'visitante' };
      await iniciar(servico(u), { id: u.uid, nome: u.displayName, email: u.email, foto: u.photoURL, nivel: d.nivel, ate: ms(d.ate), pedido: ms(d.pedido_em) });
    } catch (e) {
      console.error(e);
      await guarda.limpar();
      S.u = { email: u.email }; S.nivel = 'visitante';
      fechado({ titulo: 'Não foi possível carregar', texto: 'Tente de novo em instantes. Se continuar, fale com quem administra o Codex.' });
      $('assinarPorta').hidden = $('pedirPorta').hidden = true;
    }
  });
}

ligar();
(demo && NIVEIS[demo] ? modoDemo() : modoFirebase()).catch(e => {
  console.error(e);
  document.body.classList.remove('carregando');
  aviso('Não foi possível abrir o site', 'Confira a conexão e recarregue a página.');
});
