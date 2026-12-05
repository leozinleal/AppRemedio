import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY, NOME } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const TZ = 'America/Sao_Paulo';
const DIAS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const DIAS_NOME = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const $app = document.getElementById('app');

const st = { view: 'hoje', meds: [], doses: [], form: null, pushOk: false, erro: null };

/* ---------- datas (sempre no horário de Brasília) ---------- */
function agora() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const addDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const diaSemana = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const dataLonga = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function falta(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (h && m) return `${h}h ${m}min`;
  return h ? `${h}h` : `${m}min`;
}

/* ---------- regras ---------- */
const ativo = (med, day) => med.start_date <= day && (!med.end_date || med.end_date >= day) && med.days.includes(diaSemana(day));
function dosesDoDia(day) {
  const out = [];
  for (const med of st.meds) {
    if (!ativo(med, day)) continue;
    for (const time of med.times) {
      out.push({ med, time, ok: st.doses.some((d) => d.med_id === med.id && d.day === day && d.time === time) });
    }
  }
  return out.sort((a, b) => toMin(a.time) - toMin(b.time));
}
function sequencia() {
  const { day } = agora();
  let n = 0;
  const hoje = dosesDoDia(day);
  if (hoje.length && hoje.every((x) => x.ok)) n++;
  for (let i = 1; i <= 60; i++) {
    const l = dosesDoDia(addDias(day, -i));
    if (!l.length) continue;
    if (l.every((x) => x.ok)) n++; else break;
  }
  return n;
}

/* ---------- dados ---------- */
async function entrar() {
  const { data } = await sb.auth.getSession();
  if (data.session) return;
  const { error } = await sb.auth.signInAnonymously();
  if (error) throw new Error('Não foi possível entrar. Verifique se o login anônimo está ativado no Supabase.');
}
async function carregar() {
  const desde = addDias(agora().day, -61);
  const [m, d] = await Promise.all([
    sb.from('meds').select('*').order('created_at'),
    sb.from('doses').select('med_id,day,time').gte('day', desde),
  ]);
  if (m.error || d.error) throw new Error((m.error || d.error).message);
  st.meds = m.data; st.doses = d.data;
}
async function marcar(medId, time) {
  const { day } = agora();
  const ja = st.doses.find((x) => x.med_id === medId && x.day === day && x.time === time);
  if (ja) {
    st.doses = st.doses.filter((x) => x !== ja); render();
    const { error } = await sb.from('doses').delete().match({ med_id: medId, day, time });
    if (error) { toast('Não deu para desmarcar. Tente de novo.'); await recarregar(); }
  } else {
    st.doses.push({ med_id: medId, day, time }); render();
    const { error } = await sb.from('doses').insert({ med_id: medId, day, time });
    if (error && error.code !== '23505') { toast('Não deu para salvar. Confira a internet.'); await recarregar(); return; }
    toast('Remédio marcado como tomado!');
  }
}
async function recarregar() { try { await carregar(); } catch (e) { toast(e.message); } render(); }

/* ---------- notificações ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const instalado = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function b64(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
async function checarPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') { st.pushOk = false; return; }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  st.pushOk = !!sub;
  if (sub) await salvarSub(sub);
}
async function salvarSub(sub) {
  const j = sub.toJSON();
  await sb.from('push_subscriptions').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
}
async function ativarPush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Permissão negada. Libere em Ajustes > Notificações > Remédios.'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID_PUBLIC_KEY) });
    await salvarSub(sub);
    st.pushOk = true; toast('Notificações ativadas!'); render();
  } catch (e) { toast('Não foi possível ativar: ' + e.message); }
}

/* ---------- telas ---------- */
const GATO_DORMINDO = `<svg width="170" height="120" viewBox="0 0 170 120" aria-hidden="true">
  <path d="M128 18 a20 20 0 1 0 18 28 a16 16 0 1 1 -18 -28z" fill="#F5B841"/>
  <circle cx="30" cy="20" r="2" fill="#F3EFE6"/><circle cx="60" cy="8" r="1.5" fill="#F3EFE6"/><circle cx="100" cy="14" r="1.5" fill="#F3EFE6"/>
  <ellipse cx="85" cy="96" rx="54" ry="20" fill="#2B2F4E"/>
  <path d="M44 92 Q48 62 82 64 Q118 64 126 92 Z" fill="#3A3F66"/>
  <path d="M54 78 L58 58 L70 70 Z M84 70 L92 56 L98 70 Z" fill="#3A3F66"/>
  <path d="M62 80 Q66 83 70 80 M82 80 Q86 83 90 80" stroke="#F3EFE6" stroke-width="2" fill="none" stroke-linecap="round"/>
  <path d="M126 92 Q146 90 140 74" stroke="#3A3F66" stroke-width="8" fill="none" stroke-linecap="round"/>
  <text x="120" y="60" fill="#C9C3D9" font-size="13">z z</text></svg>`;
const GATO_ACORDADO = `<svg width="120" height="110" viewBox="0 0 64 64" aria-hidden="true">
  <path d="M12 28 L15 8 L28 20 Z M52 28 L49 8 L36 20 Z" fill="#3A3F66"/><circle cx="32" cy="36" r="22" fill="#3A3F66"/>
  <ellipse cx="24" cy="34" rx="4" ry="5" fill="#F5B841"/><ellipse cx="40" cy="34" rx="4" ry="5" fill="#F5B841"/>
  <path d="M30 41 L34 41 L32 43 Z" fill="#F6B7C9"/></svg>`;
const ICON = {
  casa: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7v9H3z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/></svg>',
  mais: '<svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  lista: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" stroke="currentColor" stroke-width="2" fill="none"/><path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

function cartaoNotificacao() {
  if (st.pushOk) return '';
  if (isIOS && !instalado()) {
    return `<div class="aviso"><strong>Instale o app para receber os avisos</strong>
      <ol><li>Toque no botão <b>Compartilhar</b> do Safari (quadrado com seta para cima).</li>
      <li>Escolha <b>Adicionar à Tela de Início</b>.</li>
      <li>Abra o app pelo ícone novo e cadastre os remédios por lá.</li></ol></div>`;
  }
  if (!('PushManager' in window)) {
    return `<div class="aviso"><strong>Este aparelho não aceita notificações deste app.</strong> No iPhone é preciso iOS 16.4 ou mais novo.</div>`;
  }
  return `<div class="aviso"><strong>Ative as notificações</strong><span>Assim o celular avisa na hora de cada remédio, mesmo com o app fechado.</span>
    <button class="btn-sec" data-acao="push">Ativar notificações</button></div>`;
}

function telaHoje() {
  const { day, min } = agora();
  const lista = dosesDoDia(day);
  const pendentes = lista.filter((x) => !x.ok);
  const atrasada = pendentes.find((x) => toMin(x.time) <= min);
  const proxima = pendentes.find((x) => toMin(x.time) > min);
  let hero;
  if (!st.meds.length) {
    hero = `<div class="hero">${GATO_ACORDADO}<span class="nome">Nenhum remédio cadastrado ainda</span>
      <button class="btn-grande" data-acao="novo">Cadastrar remédio</button></div>`;
  } else if (atrasada) {
    const m = min - toMin(atrasada.time);
    hero = `<div class="hero">${GATO_ACORDADO}<span class="rotulo">Hora do seu remédio</span>
      <span class="hora num">${atrasada.time}</span><span class="nome">${esc(atrasada.med.name)}</span>
      ${atrasada.med.dose ? `<span class="quando">${esc(atrasada.med.dose)}</span>` : ''}
      ${m >= 5 ? `<span class="quando atrasado">Era há ${falta(m)}</span>` : ''}
      <button class="btn-grande" data-acao="tomar" data-med="${atrasada.med.id}" data-hora="${atrasada.time}">Tomei</button></div>`;
  } else if (proxima) {
    hero = `<div class="hero">${GATO_DORMINDO}<span class="rotulo">Seu próximo remédio</span>
      <span class="hora num">${proxima.time}</span><span class="nome">${esc(proxima.med.name)}</span>
      <span class="quando">em ${falta(toMin(proxima.time) - min)}</span></div>`;
  } else if (lista.length) {
    hero = `<div class="hero">${GATO_DORMINDO}<span class="hora num" style="font-size:40px">Tudo tomado!</span>
      <span class="quando">Você tomou todos os remédios de hoje.</span></div>`;
  } else {
    hero = `<div class="hero">${GATO_DORMINDO}<span class="nome">Nenhum remédio para hoje</span></div>`;
  }

  const itens = lista.map((x) => `<div class="item">
      <span class="bolinha ${x.ok ? 'ok' : ''}"></span>
      <div class="info"><span class="t num">${x.time}</span><span class="n">${esc(x.med.name)}</span>${x.med.dose ? `<span class="d">${esc(x.med.dose)}</span>` : ''}</div>
      <button class="btn-tomar ${x.ok ? 'ok' : ''}" data-acao="tomar" data-med="${x.med.id}" data-hora="${x.time}" aria-pressed="${x.ok}">${x.ok ? 'Tomado' : 'Tomar'}</button>
    </div>`).join('');
  const feitos = lista.filter((x) => x.ok).length;
  const seq = sequencia();

  return `<header class="topo"><div><small>${dataLonga(day)}</small><h1>Oi, ${esc(NOME)}!</h1></div></header>
    ${cartaoNotificacao()}
    ${hero}
    ${lista.length ? `<section class="secao"><h2>Seus remédios de hoje</h2><div class="lista">${itens}</div></section>` : ''}
    ${st.meds.length ? `<div class="linha2">
      <div class="mini"><span class="num">${feitos}/${lista.length}</span><span>tomados hoje</span></div>
      <div class="mini"><span class="num">${seq} ${seq === 1 ? 'dia' : 'dias'}</span><span>sem esquecer nenhum</span></div></div>` : ''}`;
}

function telaRemedios() {
  const { day } = agora();
  if (!st.meds.length) return `<header class="topo"><h1>Meus remédios</h1></header><p class="vazio">Nenhum remédio cadastrado.</p>`;
  const itens = st.meds.map((m) => {
    const dias = m.days.length === 7 ? 'Todos os dias' : m.days.slice().sort().map((d) => DIAS_NOME[d].slice(0, 3)).join(', ');
    const fim = m.end_date ? (m.end_date < day ? ' · encerrado' : ` · até ${m.end_date.split('-').reverse().join('/')}`) : ' · uso contínuo';
    return `<div class="item"><div class="info"><span class="n">${esc(m.name)}</span>
      <span class="d">${m.times.join(' · ')}${m.dose ? ' — ' + esc(m.dose) : ''}</span><span class="d">${dias}${fim}</span></div>
      <button class="btn-tomar" data-acao="editar" data-med="${m.id}">Editar</button></div>`;
  }).join('');
  return `<header class="topo"><h1>Meus remédios</h1></header><div class="lista">${itens}</div>`;
}

function telaForm() {
  const f = st.form;
  const horarios = f.times.map((t, i) => `<div class="horario">
      <input type="time" value="${t}" data-hora-i="${i}" aria-label="Horário ${i + 1}" required>
      ${f.times.length > 1 ? `<button type="button" class="btn-x" data-acao="tirar-hora" data-i="${i}" aria-label="Remover horário">×</button>` : ''}
    </div>`).join('');
  const dias = DIAS.map((l, i) => `<button type="button" class="dia" data-acao="dia" data-i="${i}" aria-pressed="${f.days.includes(i)}" aria-label="${DIAS_NOME[i]}">${l}</button>`).join('');
  return `<header class="topo"><h1>${f.id ? 'Editar remédio' : 'Novo remédio'}</h1></header>
    <form id="form" novalidate>
      <label>Nome do remédio<input type="text" name="name" value="${esc(f.name)}" placeholder="Ex.: Remédio da pressão" required autocomplete="off"></label>
      <label>Dose (opcional)<input type="text" name="dose" value="${esc(f.dose)}" placeholder="Ex.: 1 comprimido após comer" autocomplete="off"></label>
      <fieldset><legend>Horários</legend><div class="horarios">${horarios}</div>
        <button type="button" class="btn-add" data-acao="mais-hora">+ adicionar horário</button></fieldset>
      <fieldset><legend>Dias da semana</legend><div class="dias">${dias}</div></fieldset>
      <div class="datas">
        <label>Começa em<input type="date" name="start_date" value="${f.start_date}" required></label>
        <label>Termina em<input type="date" name="end_date" value="${f.end_date || ''}"></label>
      </div>
      <span class="dica">Deixe "Termina em" vazio se for uso contínuo.</span>
      <button type="submit" class="btn-grande">Salvar remédio</button>
      ${f.id ? '<button type="button" class="btn-excluir" data-acao="excluir">Excluir remédio</button>' : ''}
    </form>`;
}

function render() {
  if (st.erro) { $app.innerHTML = `<div class="aviso"><strong>Algo deu errado</strong><span>${esc(st.erro)}</span></div>`; return; }
  const corpo = st.view === 'hoje' ? telaHoje() : st.view === 'remedios' ? telaRemedios() : telaForm();
  const aba = (v, rot, ic) => `<button data-acao="ir" data-view="${v}" ${st.view === v ? 'aria-current="page"' : ''}>${ic}${rot}</button>`;
  $app.innerHTML = corpo + `<nav class="abas">${aba('hoje', 'Hoje', ICON.casa)}
    <button class="mais" data-acao="novo" aria-label="Cadastrar remédio">${ICON.mais}</button>
    ${aba('remedios', 'Remédios', ICON.lista)}</nav>`;
}

/* ---------- ações ---------- */
function abrirForm(med) {
  const { day } = agora();
  st.form = med
    ? { id: med.id, name: med.name, dose: med.dose || '', times: [...med.times], days: [...med.days], start_date: med.start_date, end_date: med.end_date }
    : { id: null, name: '', dose: '', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], start_date: day, end_date: null };
  st.view = 'form'; render(); scrollTo(0, 0);
}
function lerForm() {
  const el = document.getElementById('form');
  if (!el) return;
  const c = el.elements; st.form.name = c.namedItem('name').value; st.form.dose = c.namedItem('dose').value;
  st.form.start_date = c.namedItem('start_date').value; st.form.end_date = c.namedItem('end_date').value || null;
  st.form.times = [...el.querySelectorAll('[data-hora-i]')].map((i) => i.value);
}
async function salvar() {
  lerForm();
  const f = st.form;
  const times = [...new Set(f.times.filter(Boolean))].sort();
  if (!f.name.trim()) return toast('Escreva o nome do remédio.');
  if (!times.length) return toast('Coloque pelo menos um horário.');
  if (!f.days.length) return toast('Escolha pelo menos um dia.');
  if (f.end_date && f.end_date < f.start_date) return toast('A data final é antes da inicial.');
  const dados = { name: f.name.trim(), dose: f.dose.trim() || null, times, days: [...f.days].sort(), start_date: f.start_date, end_date: f.end_date };
  const { error } = f.id ? await sb.from('meds').update(dados).eq('id', f.id) : await sb.from('meds').insert(dados);
  if (error) return toast('Não deu para salvar: ' + error.message);
  toast('Remédio salvo!');
  st.view = 'hoje'; st.form = null; await recarregar();
}

$app.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const a = b.dataset.acao;
  if (a === 'tomar') return marcar(b.dataset.med, b.dataset.hora);
  if (a === 'ir') { st.view = b.dataset.view; render(); return scrollTo(0, 0); }
  if (a === 'novo') return abrirForm(null);
  if (a === 'editar') return abrirForm(st.meds.find((m) => m.id === b.dataset.med));
  if (a === 'push') return ativarPush();
  if (a === 'mais-hora') { lerForm(); st.form.times.push('12:00'); return render(); }
  if (a === 'tirar-hora') { lerForm(); st.form.times.splice(Number(b.dataset.i), 1); return render(); }
  if (a === 'dia') {
    lerForm(); const i = Number(b.dataset.i);
    st.form.days = st.form.days.includes(i) ? st.form.days.filter((d) => d !== i) : [...st.form.days, i];
    return render();
  }
  if (a === 'excluir') {
    if (!confirm('Excluir este remédio? Os avisos dele vão parar.')) return;
    const { error } = await sb.from('meds').delete().eq('id', st.form.id);
    if (error) return toast('Não deu para excluir.');
    toast('Remédio excluído.'); st.view = 'remedios'; st.form = null; return recarregar();
  }
});
$app.addEventListener('submit', (e) => { e.preventDefault(); salvar(); });

let tId;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(tId); tId = setTimeout(() => t.classList.remove('on'), 2600);
}

/* ---------- início ---------- */
(async () => {
  try {
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker.register('sw.js');
      navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'recarregar') recarregar(); });
    }
    await entrar();
    await carregar();
    await checarPush().catch(() => {});
  } catch (e) { st.erro = e.message; }
  render();
  // Atualiza a contagem regressiva e os dados quando volta ao app
  setInterval(() => { if (st.view === 'hoje') render(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.view !== 'form') recarregar(); });
})();
