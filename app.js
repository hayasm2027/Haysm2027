const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } };
let session = load('session', null), view = 'public', tab = 'updates', timer, me = null;

function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t.h); t.h = setTimeout(() => t.style.display = 'none', 4500) }

async function api(path, { method = 'GET', body, headers = {}, raw, retry = true } = {}) {
  const h = { apikey: CONFIG.key, ...headers };
  if (session) h.Authorization = 'Bearer ' + session.access_token;
  if (body && !raw) h['Content-Type'] = 'application/json';
  const r = await fetch(CONFIG.url + path, { method, headers: h, body: raw ? body : body && JSON.stringify(body) });
  if (r.status === 401 && session && retry && await refresh()) return api(path, { method, body, headers, raw, retry: false });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!r.ok) { const e = new Error(data?.message || data?.msg || data?.error_description || 'Request failed'); e.status = r.status; throw e }
  return data;
}
async function refresh() {
  const r = await fetch(CONFIG.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: CONFIG.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: session.refresh_token }) });
  if (!r.ok) { if (r.status < 500) setSession(null); return false }
  setSession(await r.json()); return true;
}
function setSession(s) { session = s && { access_token: s.access_token, refresh_token: s.refresh_token, id: s.user.id }; save('session', session) }
const rpc = (fn, args) => api('/rest/v1/rpc/' + fn, { method: 'POST', body: args || {} });
async function all(table, query = 'select=*') {   // reads past the 1000 row limit
  let out = [], page;
  do { page = await api(`/rest/v1/${table}?${query}&limit=1000&offset=${out.length}`); out = out.concat(page) } while (page.length === 1000);
  return out;
}

function go(v) { view = v; clearInterval(timer); render() }
async function render() {
  try {
    if (view === 'public') { await publicPage(); timer = setInterval(() => publicPage().catch(() => {}), 30000) }
    else if (view === 'agent') await agentPage();
    else await adminPage();
  } catch (e) { $('#app').innerHTML = `<div class="card">${esc(e.message === 'Failed to fetch' ? 'No network. Try again.' : e.message)}</div>` }
}

/* ---------- public ---------- */
async function publicPage() {
  let d, old = false;
  try { d = await rpc('public_snapshot'); save('snapshot', d) }
  catch (e) { d = load('snapshot'); old = true; if (!d) throw e }
  if (view !== 'public') return;
  $('#app').innerHTML = `${d.sample ? '<div class="card urgent">SAMPLE DATA: for testing and presentation only.</div>' : ''}
  <p class="muted">${old ? 'Offline. Saved copy from' : 'Updated'} ${esc(new Date(d.time).toLocaleTimeString())}</p>` +
  d.races.map(r => {
    const total = r.candidates.reduce((a, c) => a + c.votes, 0);
    return `<div class="card"><h2>${esc(r.title)}</h2><p class="muted">${r.reported} of ${r.units} polling units reported · ${r.proof} with result sheet · ${r.reported - r.proof} awaiting proof</p>` +
      r.candidates.map(c => { const pc = total ? Math.round(c.votes * 100 / total) : 0; return `<div class="item"><b>${esc(c.party)}</b> ${esc(c.name)}<br>${c.votes.toLocaleString()} votes (${pc}%)<div class="bar"><i style="width:${pc}%"></i></div></div>` }).join('') + '</div>';
  }).join('') +
  `<div class="card"><h2>From the polling units</h2>${d.updates.map(u => `<div class="item"><span class="${u.urgent ? 'urgent' : ''}">${u.urgent ? 'URGENT: ' : ''}${esc(u.message)}</span><br><span class="muted">${esc(u.unit)}, ${esc(u.ward)}, ${esc(u.lga)} · ${new Date(u.created_at).toLocaleTimeString()}</span></div>`).join('') || '<p class="muted">No updates yet.</p>'}</div>`;
}

/* ---------- login ---------- */
const emailFor = phone => phone.replace(/\D/g, '').slice(-10).replace(/^/, '0') + '@agent.hayasm.app';
function loginForm() {
  $('#app').innerHTML = `<div class="card"><h2>Log in</h2><input id="ph" inputmode="tel" placeholder="Phone number"><input id="pw" type="password" placeholder="Password"><button onclick="login()">Log in</button></div>
  <div class="card"><h2>New agent</h2><input id="nm" placeholder="Full name"><input id="ph2" inputmode="tel" placeholder="Phone number"><input id="pw2" type="password" placeholder="Choose a password (6+ characters)">
  <label><input type="checkbox" id="pl">I pledge to send only true and correct information.</label><br><br><button onclick="signup()">Register</button></div>`;
}
async function auth(path, body) {
  try {
    const s = await api(path, { method: 'POST', body });
    if (!s.access_token) throw new Error('Turn OFF "Confirm email" in Supabase Authentication settings, then try again.');
    setSession(s); render();
  } catch (e) { toast(e.message) }
}
function login() { auth('/auth/v1/token?grant_type=password', { email: emailFor($('#ph').value), password: $('#pw').value }) }
function signup() {
  const phone = $('#ph2').value;
  if (!$('#nm').value.trim() || phone.replace(/\D/g, '').length < 10) return toast('Enter your name and full phone number');
  if (!$('#pl').checked) return toast('You must accept the pledge');
  auth('/auth/v1/signup', { email: emailFor(phone), password: $('#pw2').value, data: { full_name: $('#nm').value.trim(), pledge: 'true' } });
}
function logout() {
  if (load('queue', []).length && !confirm('Some reports are not sent yet. They stay on this phone until you log in again. Log out?')) return;
  setSession(null); me = null; save('me', null); render();
}
async function whoAmI() {
  try {
    me = (await api(`/rest/v1/profiles?id=eq.${session.id}&select=*`))[0];
    if (me) { me.unit = me.unit_id && (await api('/rest/v1/units?id=eq.' + me.unit_id))[0]; me.races = await all('races'); me.cands = await all('candidates', 'select=*&order=id'); save('me', me) }
  } catch (e) { me = load('me'); if (!me || me.id !== session?.id) throw e }
}

/* ---------- agent ---------- */
async function agentPage() {
  if (!session) return loginForm();
  await whoAmI();
  if (view !== 'agent') return;
  if (!me?.verified || !me.unit) { $('#app').innerHTML = `<div class="card"><h2>Waiting for verification</h2><p>${esc(me?.full_name)}, the situation room must verify you and assign your polling unit.</p><button onclick="render()">Check again</button> <button class="alt" onclick="logout()">Log out</button></div>`; return }
  const races = me.races.filter(r => r.lgas.includes(me.unit.lga));
  $('#app').innerHTML = `<p><b>${esc(me.unit.name)}</b>, ${esc(me.unit.ward)}, ${esc(me.unit.lga)}<br><span class="muted">${esc(me.full_name)} · your SMS PIN: <b>${esc(me.sms_pin)}</b> (keep it secret)</span></p>
  <div id="q"></div>
  <div class="card"><h2>Live update</h2>
   <div class="row">${[['OPENING', 'Officials and materials have arrived'], ['OPENING', 'Voting has started'], ['VOTING', 'Long queue at the unit'], ['VOTING', 'Accreditation machine problem'], ['COUNTING', 'Counting has started']].map(([c, m]) => `<button class="alt" onclick="update('${c}','${m}')">${m}</button>`).join('')}</div>
   <textarea id="msg" maxlength="300" placeholder="Or type what is happening"></textarea>
   <label><input type="checkbox" id="urg">Urgent (violence or disruption)</label><br><br>
   <button onclick="typed()">Send update</button> <button class="alt" onclick="smsUpdate()">Send by SMS</button></div>
  <div class="card"><h2>Result</h2><select id="race" onchange="fields()">${races.map(r => `<option value="${r.id}">${esc(r.title)}</option>`).join('')}</select><div id="votes"></div>
   <label class="muted">Photo of signed result sheet<input type="file" id="photo" accept="image/*" capture="environment"></label>
   <button onclick="report()">Send result</button> <button class="alt" onclick="smsReport()">Send by SMS</button></div>
  <button class="alt" onclick="logout()">Log out</button>`;
  fields(); showQueue(); flush();
}
function fields() {
  const id = +$('#race')?.value;
  $('#votes').innerHTML = me.cands.filter(c => c.race_id === id).map(c => `<label>${esc(c.party)}: ${esc(c.name)}<input class="v" data-p="${esc(c.party)}" inputmode="numeric" placeholder="Votes"></label>`).join('');
}
function readVotes() {
  const votes = {};
  for (const i of document.querySelectorAll('.v')) { if (!/^\d{1,6}$/.test(i.value.trim())) { toast('Enter a number for every party (0 if none)'); return null } votes[i.dataset.p] = +i.value }
  return Object.keys(votes).length ? votes : null;
}
const kindOf = () => me.races.find(r => r.id === +$('#race').value).kind;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
function shrink(file) {   // about 100 KB, to save data
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); ok(c.toDataURL('image/jpeg', .6)) };
    img.onerror = () => no(new Error('Could not read that photo'));
    img.src = URL.createObjectURL(file);
  });
}
function enqueue(item) {
  const q = load('queue', []); q.push({ ...item, owner: session.id, id: newId() });
  if (!save('queue', q)) { toast('Phone storage is full. NOT saved. Send by SMS.'); return false }
  showQueue(); flush(); return true;
}
function update(category, message, urgent = false) { if (enqueue({ fn: 'submit_update', args: { p_category: category, p_message: message, p_urgent: urgent } })) toast('Saved. Sending…') }
function typed() { const m = $('#msg').value.trim(); if (!m) return toast('Type the update first'); update($('#urg').checked ? 'INCIDENT' : 'VOTING', m, $('#urg').checked); $('#msg').value = '' }
async function report() {
  const votes = readVotes(); if (!votes) return;
  const summary = Object.entries(votes).map(([p, v]) => p + ': ' + v).join('\n');
  if (!confirm('Please check before sending:\n' + summary)) return;
  try {
    const file = $('#photo').files[0];
    if (enqueue({ fn: 'submit_report', args: { p_kind: kindOf(), p_votes: votes }, photo: file ? await shrink(file) : null })) toast('Saved. Sending…');
  } catch (e) { toast(e.message) }
}
let sending = false;
async function flush() {
  if (sending || !session) return; sending = true;
  try {
    for (const item of load('queue', []).filter(i => i.owner === session.id && !i.error)) {
      try {
        const args = { ...item.args, p_client: item.id };
        if (item.fn === 'submit_report') {
          args.p_sheet = null;
          if (item.photo) {
            args.p_sheet = `${session.id}/${item.id}.jpg`;
            const blob = await (await fetch(item.photo)).blob();
            await api('/storage/v1/object/sheets/' + args.p_sheet, { method: 'POST', body: blob, raw: true, headers: { 'Content-Type': 'image/jpeg' } })
              .catch(e => { if (!/exist|duplicate/i.test(e.message)) throw e });
          }
        }
        const res = await rpc(item.fn, args);
        save('queue', load('queue', []).filter(i => i.id !== item.id));
        toast(res === 'held' ? 'Received. The situation room will check it.' : 'Sent.');
      } catch (e) {
        if (!e.status || e.status >= 500 || e.status === 401) break;   // network: try later
        const q = load('queue', []); q.find(i => i.id === item.id).error = e.message; save('queue', q); toast('Not accepted: ' + e.message);
      }
    }
  } finally { sending = false; showQueue() }
}
function showQueue() {
  const el = $('#q'); if (!el || !session) return;
  const q = load('queue', []).filter(i => i.owner === session.id);
  el.innerHTML = q.length ? `<div class="card urgent">${q.length} not sent yet (saved on this phone)` + q.filter(i => i.error).map(i => `<div class="item">${esc(i.error)} <button class="alt" onclick="drop('${i.id}')">Remove</button></div>`).join('') + '</div>' : '';
}
function drop(id) { save('queue', load('queue', []).filter(i => i.id !== id)); showQueue() }
function sms(body) {
  if (!CONFIG.smsNumber) return toast('The SMS number is not set yet');
  location.href = `sms:${CONFIG.smsNumber}?body=${encodeURIComponent(body)}`;
}
function smsReport() { const v = readVotes(); if (v) sms(`${me.sms_pin} ${kindOf()} ` + Object.entries(v).map(([p, n]) => p + ' ' + n).join(' ')) }
function smsUpdate() { const m = $('#msg').value.trim(); if (!m) return toast('Type the update first'); sms(`${me.sms_pin} ${$('#urg').checked ? 'SOS' : 'MSG'} ${m}`) }

/* ---------- situation room ---------- */
async function adminPage() {
  if (!session) return loginForm();
  await whoAmI();
  if (view !== 'admin') return;
  if (me?.role !== 'admin') { $('#app').innerHTML = '<div class="card">This page is for situation room admins only.</div><button class="alt" onclick="logout()">Log out</button>'; return }
  $('#app').innerHTML = `<div class="row">${[['updates', 'Updates'], ['results', 'Results'], ['missing', 'Missing'], ['agents', 'Agents'], ['setup', 'Setup']].map(([k, n]) => `<button class="${k === tab ? '' : 'alt'}" onclick="tab='${k}';go('admin')">${n}</button>`).join('')} <button class="alt" onclick="logout()">Log out</button></div><div id="pane">Loading…</div>`;
  clearInterval(timer);
  await pane();
  if (['updates', 'results', 'missing'].includes(tab)) timer = setInterval(() => pane().catch(() => {}), 8000);
}
const unitsBy = async () => Object.fromEntries((await all('units', 'select=*&order=id')).map(u => [u.id, u]));
const where = u => u ? `${esc(u.code)} ${esc(u.name)}, ${esc(u.ward)}, ${esc(u.lga)}` : '';
async function pane() {
  const t = tab; let html = '';
  if (t === 'updates') {
    const [units, ups] = [await unitsBy(), await api('/rest/v1/updates?select=*,profiles(full_name,phone)&order=id.desc&limit=60')];
    html = ups.map(u => `<div class="card"><span class="${u.urgent ? 'urgent' : ''}">${u.urgent ? 'URGENT: ' : ''}${esc(u.message)}</span><br><span class="muted">${where(units[u.unit_id])}<br>${esc(u.profiles?.full_name)} ${esc(u.profiles?.phone && '0' + u.profiles.phone)} · ${new Date(u.created_at).toLocaleTimeString()} · ${u.via} · <b>${u.status}</b></span><br>
      <button onclick="set('updates',${u.id},{status:'public'})">Show to public</button> <button class="alt" onclick="set('updates',${u.id},{status:'hidden'})">Hide</button></div>`).join('') || '<p>No updates yet.</p>';
  } else if (t === 'results') {
    const [units, reps, races] = [await unitsBy(), await api('/rest/v1/reports?select=*,profiles(full_name,phone)&order=id.desc&limit=80'), await all('races')];
    const rn = Object.fromEntries(races.map(r => [r.id, r.title]));
    reps.sort((a, b) => (b.status === 'held') - (a.status === 'held') || b.id - a.id);
    html = reps.map(r => `<div class="card"><b>${esc(rn[r.race_id])}</b> <span class="${r.status === 'held' ? 'urgent' : 'muted'}">${r.status}</span><br>${Object.entries(r.votes).map(([p, v]) => `${esc(p)}: <b>${esc(v)}</b>`).join(' · ')}<br><span class="muted">${where(units[r.unit_id])}<br>${esc(r.profiles?.full_name)} · ${new Date(r.created_at).toLocaleTimeString()} · ${r.via} · ${r.sheet_path ? '' : 'awaiting proof'}</span><br>
      ${r.sheet_path ? `<button class="alt" onclick="photo('${esc(r.sheet_path)}')">View sheet</button> ` : ''}<button onclick="set('reports',${r.id},{status:'accepted'})">Accept</button> <button class="bad" onclick="set('reports',${r.id},{status:'rejected'})">Reject</button></div>`).join('') || '<p>No results yet.</p>';
  } else if (t === 'missing') {
    const [units, races, reps] = [await all('units', 'select=*&order=code'), await all('races', 'select=*&order=id'), await all('reports', 'select=unit_id,race_id&status=eq.accepted&order=id')];
    const done = new Set(reps.map(r => r.unit_id + '/' + r.race_id));
    html = races.map(r => { const m = units.filter(u => r.lgas.includes(u.lga) && !done.has(u.id + '/' + r.id)); return `<div class="card"><h2>${esc(r.title)}</h2><p>${m.length} units have not reported</p>${m.slice(0, 100).map(u => `<div class="item muted">${where(u)}</div>`).join('')}</div>` }).join('');
  } else if (t === 'agents') {
    const [units, people] = [await unitsBy(), await all('profiles', 'select=*&order=verified,full_name')];
    html = people.map(p => `<div class="card"><b>${esc(p.full_name)}</b> · 0${esc(p.phone)} ${p.role === 'admin' ? '(admin)' : ''}<br><span class="muted">${p.verified ? 'Verified' : 'NOT verified'} · ${p.pledged_at ? 'pledged' : 'no pledge'} · ${where(units[p.unit_id]) || 'no unit'}</span>
      <input id="u${p.id}" placeholder="Polling unit code" value="${esc(units[p.unit_id]?.code)}"><button onclick="verify('${p.id}')">Verify and assign</button> <button class="alt" onclick="set('profiles','${p.id}',{verified:false})">Block</button></div>`).join('');
  } else {
    const [races, cands, secret, units] = [await all('races', 'select=*&order=id'), await all('candidates', 'select=*&order=id'), await api('/rest/v1/settings?key=eq.sms_secret'), await all('units', 'select=id')];
    html = `<div class="card"><h2>Candidates</h2>${cands.map(c => `<div class="item">${esc(races.find(r => r.id === c.race_id)?.title)}: <b>${esc(c.party)}</b> ${esc(c.name)} <button class="alt" onclick="removeCand(${c.id})">Remove</button></div>`).join('')}
      <select id="cr">${races.map(r => `<option value="${r.id}">${esc(r.title)}</option>`).join('')}</select><input id="cp" placeholder="Party, e.g. ABC"><input id="cn" placeholder="Candidate name"><button onclick="addCand()">Add candidate</button></div>
    <div class="card"><h2>Polling units (${units.length})</h2><p class="muted">One per line: code, LGA, ward, unit name</p><textarea id="csv" rows="6" placeholder="05-02-01-001,Bauchi,Ward name,Unit name"></textarea><button onclick="importUnits()">Add units</button> <button class="bad" onclick="clearSample()">Delete all sample data</button></div>
    <div class="card"><h2>SMS receiving phone</h2><p class="muted">In an SMS forwarder app, send each message as a POST to:</p><p style="word-break:break-all">${esc(CONFIG.url)}/rest/v1/rpc/receive_sms</p><p class="muted">Header <b>apikey</b>: your publishable key. Header <b>Content-Type</b>: application/json. Body:</p><p style="word-break:break-all">{"p_secret":"${esc(secret[0]?.value)}","p_from":"SENDER","p_body":"MESSAGE"}</p><p class="muted">Replace SENDER and MESSAGE with the app's placeholders. Keep the secret private.</p></div>`;
  }
  if (t === tab && view === 'admin' && $('#pane')) $('#pane').innerHTML = html;
}
async function act(fn, ok = 'Done') { try { await fn(); toast(ok); await pane() } catch (e) { toast(e.message) } }
const set = (table, id, body) => act(() => api(`/rest/v1/${table}?id=eq.${id}`, { method: 'PATCH', body }));
async function verify(id) {
  const code = document.getElementById('u' + id).value.trim();
  const u = await api('/rest/v1/units?code=eq.' + encodeURIComponent(code));
  if (!u.length) return toast('No polling unit with that code');
  set('profiles', id, { unit_id: u[0].id, verified: true });
}
async function photo(path) {
  const w = window.open('', '_blank');
  try { const r = await api('/storage/v1/object/sign/sheets/' + path, { method: 'POST', body: { expiresIn: 600 } }); const url = CONFIG.url + '/storage/v1' + r.signedURL; w ? w.location = url : location.href = url }
  catch (e) { w?.close(); toast(e.message) }
}
const addCand = () => act(() => api('/rest/v1/candidates', { method: 'POST', body: { race_id: +$('#cr').value, party: $('#cp').value.trim().toUpperCase(), name: $('#cn').value.trim() } }));
const removeCand = id => confirm('Remove this candidate?') && act(() => api('/rest/v1/candidates?id=eq.' + id, { method: 'DELETE' }));
function importUnits() {
  const rows = $('#csv').value.split('\n').filter(l => l.trim()).map(l => { const [code, lga, ward, ...n] = l.split(',').map(s => s.trim()); return { code, lga, ward, name: n.join(', ') } });
  if (!rows.length || rows.some(r => !r.name)) return toast('Each line needs: code, LGA, ward, name');
  const known = ['Alkaleri','Bauchi','Bogoro','Dambam','Darazo','Dass','Gamawa','Ganjuwa','Giade','Itas/Gadau',"Jama'are",'Katagum','Kirfi','Misau','Ningi','Shira','Tafawa Balewa','Toro','Warji','Zaki'];
  for (const r of rows) { const m = known.find(k => k.toLowerCase() === r.lga.toLowerCase()); if (!m) return toast('Unknown LGA: ' + r.lga); r.lga = m }
  act(async () => { for (let i = 0; i < rows.length; i += 500) await api('/rest/v1/units?on_conflict=code', { method: 'POST', body: rows.slice(i, i + 500), headers: { Prefer: 'resolution=merge-duplicates' } }) }, rows.length + ' units added');
}
function clearSample() {
  if (!confirm('Delete sample units, their reports and sample candidates?')) return;
  act(async () => {
    const ids = (await api('/rest/v1/units?code=like.SAMPLE*&select=id')).map(u => u.id).join(',');
    if (ids) for (const t of ['reports', 'updates']) await api(`/rest/v1/${t}?unit_id=in.(${ids})`, { method: 'DELETE' });
    await api('/rest/v1/units?code=like.SAMPLE*', { method: 'DELETE' });
    await api('/rest/v1/candidates?name=like.Sample*', { method: 'DELETE' });
  });
}

const net = () => $('#net').textContent = navigator.onLine ? '' : 'You are offline.';
addEventListener('online', () => { net(); flush() }); addEventListener('offline', net); net();
setInterval(flush, 20000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
