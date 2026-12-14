// Paste your values from Supabase > Project Settings > API (use the anon key only)
const db = supabase.createClient('https://YOUR-PROJECT.supabase.co', 'YOUR-ANON-KEY');
const view = document.getElementById('view'), nav = document.getElementById('nav');
let me, page = 'Dashboard';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const role = () => me.role !== 'officer' ? me.role : me.position === 'President' ? 'president' : 'officer';
const when = d => new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
const statusOf = t => !['Completed', 'Cancelled', 'Rejected', 'For Review'].includes(t.status) && new Date(t.deadline) < new Date() ? 'Overdue' : t.status;
const field = (name, label, type = 'text', req = true) => `<label>${label}<input name="${name}" type="${type}" ${req ? 'required' : ''}></label>`;
const options = list => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');

async function run(query) {
  const { data, error } = await query;
  if (error) { alert(error.message); throw error; }
  return data;
}
function onSubmit(id, fn) {
  document.getElementById(id).onsubmit = async e => {
    e.preventDefault();
    await fn(Object.fromEntries(new FormData(e.target)), e.target);
  };
}

function authScreen(register) {
  nav.hidden = true;
  const positions = ['President', 'Vice President', 'BOD', 'Monitor', 'USC Representative', 'Section Representative', 'Adviser'];
  view.innerHTML = `<form class="box" id="auth"><h1>${register ? 'Register' : 'Council Tasks'}</h1>
    ${register ? field('full_name', 'Full name') + field('nickname', 'Nickname') + field('username', 'Username') +
      `<label>Position<select name="position">${options(positions.map(p => [p, p]))}</select></label>` + field('department', 'Department or section') : ''}
    ${field('email', 'Email', 'email')}${field('password', 'Password', 'password')}
    ${register ? field('confirm', 'Confirm password', 'password') : ''}
    <button>${register ? 'Create account' : 'Log in'}</button>
    <button type="button" id="swap">${register ? 'Back to login' : 'Register'}</button>
    ${register ? '' : '<button type="button" id="forgot">Forgot password</button>'}</form>`;
  document.getElementById('swap').onclick = () => authScreen(!register);
  if (!register) document.getElementById('forgot').onclick = async () => {
    const email = prompt('Your email');
    if (email) { await run(db.auth.resetPasswordForEmail(email, { redirectTo: location.href })); alert('Check your email.'); }
  };
  onSubmit('auth', async ({ email, password, confirm, ...meta }) => {
    if (register && password !== confirm) return alert('Passwords do not match.');
    await run(register ? db.auth.signUp({ email, password, options: { data: meta } }) : db.auth.signInWithPassword({ email, password }));
    if (register) alert('Registered. Confirm your email if asked, then wait for Admin approval.');
    start();
  });
}

async function start() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return authScreen();
  me = await run(db.from('profiles').select().eq('id', session.user.id).single());
  if (me.status !== 'active') {
    nav.hidden = true;
    view.innerHTML = `<div class="box">Your account is ${esc(me.status)}. <button onclick="logout()">Log out</button></div>`;
    return;
  }
  render();
}
async function logout() { await db.auth.signOut(); location.reload(); }

async function render() {
  const pages = ['Dashboard', 'Tasks', 'Leaderboard', 'Announcements', 'Notifications'];
  if (['adviser', 'president'].includes(role())) pages.splice(2, 0, 'New task');
  if (role() === 'admin') pages.push('Accounts');
  nav.hidden = false;
  nav.innerHTML = pages.map(p => `<button class="${p === page ? 'on' : ''}" data-p="${p}">${p}</button>`).join('') + '<button onclick="logout()">Log out</button>';
  nav.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { page = b.dataset.p; render(); });
  await screens[page]();
}

const getTasks = () => run(db.from('tasks').select('*, checklist(*), officer:profiles!assigned_to(full_name)').eq('archived', false).order('deadline'));

function taskCard(t) {
  const mine = t.assigned_to === me.id, s = statusOf(t), items = t.checklist.sort((a, b) => a.id - b.id);
  const working = mine && ['Accepted', 'Ongoing', 'Revision Required'].includes(t.status);
  const reviewer = !mine && t.status === 'For Review' && (t.created_by === me.id || ['adviser', 'president'].includes(role()));
  const btn = (a, l) => `<button data-a="${a}" data-id="${t.id}">${l}</button>`;
  return `<div class="box"><h3>${esc(t.title)} <span class="tag ${s.split(' ')[0]}">${s}</span></h3>
    <p>${esc(t.description)}</p><p>${esc(t.officer.full_name)}, due ${when(t.deadline)}. Scope: ${t.scope}</p>
    ${items.length ? `<progress max="${items.length}" value="${items.filter(i => i.done).length}"></progress>` : ''}
    ${items.map(i => `<div><input type="checkbox" data-item="${i.id}" ${i.done ? 'checked' : ''} ${working ? '' : 'disabled'}>${esc(i.label)}</div>`).join('')}
    ${t.report ? `<p><b>Report:</b> ${esc(t.report)}</p>` : ''}${t.feedback ? `<p><b>Remarks:</b> ${esc(t.feedback)}</p>` : ''}
    ${mine && t.status === 'Pending Acceptance' ? btn('accept', 'Accept') + btn('reject', 'Reject') : ''}
    ${working ? btn('submit', 'Submit report') : ''}${reviewer ? btn('approve', 'Approve') + btn('revise', 'Request revision') : ''}
    ${t.created_by === me.id && t.status !== 'Completed' ? btn('cancel', 'Cancel task') : ''}</div>`;
}

const screens = {
  async Dashboard() {
    const tasks = await getTasks();
    const list = ['admin', 'adviser', 'president'].includes(role()) ? tasks : tasks.filter(t => t.assigned_to === me.id);
    const count = s => list.filter(t => statusOf(t) === s).length;
    view.innerHTML = `<h1>Hello, ${esc(me.nickname || me.full_name)}</h1><div class="stats">
      <div class="box"><b>${list.length}</b>Total tasks</div>
      ${['Pending Acceptance', 'Accepted', 'Ongoing', 'For Review', 'Completed', 'Overdue'].map(s => `<div class="box"><b>${count(s)}</b>${s}</div>`).join('')}</div>`;
  },
  async Tasks() {
    view.innerHTML = '<h1>Tasks</h1>' + ((await getTasks()).map(taskCard).join('') || '<p>No tasks yet.</p>');
    view.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      let text = null;
      if (['reject', 'submit', 'revise'].includes(a)) { text = prompt(a === 'submit' ? 'Accomplishment report' : 'Reason'); if (!text) return; }
      if (a === 'cancel' && !confirm('Cancel this task?')) return;
      await run(db.rpc('task_action', { p_id: +b.dataset.id, p_action: a, p_text: text }));
      render();
    });
    view.querySelectorAll('[data-item]').forEach(c => c.onchange = async () => { await run(db.rpc('toggle_item', { p_id: +c.dataset.item })); render(); });
  },
  async 'New task'() {
    const officers = await run(db.from('profiles').select().eq('role', 'officer').eq('status', 'active'));
    view.innerHTML = `<form class="box" id="task"><h1>New task</h1>${field('title', 'Title')}
      <label>Description<textarea name="description"></textarea></label>
      <label>Assign to<select name="assigned_to">${options(officers.filter(o => o.id !== me.id).map(o => [o.id, `${o.full_name} (${o.position})`]))}</select></label>
      ${field('deadline', 'Deadline (Philippine time)', 'datetime-local')}
      <label>Difficulty<select name="difficulty">${options([[20, 'Normal'], [10, 'Easy'], [30, 'Difficult'], [50, 'Major activity']])}</select></label>
      <label>Scope<select name="scope">${options([['assigned', 'Assigned members only'], ['office', 'Within the office'], ['department', 'Whole department'], ['university', 'Whole university']])}</select></label>
      <label>Checklist (one item per line)<textarea name="items"></textarea></label><button>Assign task</button></form>`;
    onSubmit('task', async ({ items, ...t }) => {
      t.deadline += ':00+08:00';
      const row = await run(db.from('tasks').insert(t).select('id').single());
      const list = items.split('\n').map(l => l.trim()).filter(Boolean).map(label => ({ task_id: row.id, label }));
      if (list.length) await run(db.from('checklist').insert(list));
      page = 'Tasks'; render();
    });
  },
  async Leaderboard() {
    const rows = await run(db.from('points').select('points, officer_id, officer:profiles(full_name, position)'));
    const totals = {};
    rows.forEach(r => { const x = totals[r.officer_id] ||= { ...r.officer, pts: 0, n: 0 }; x.pts += r.points; x.n++; });
    view.innerHTML = `<h1>Leaderboard</h1><div class="box"><table><tr><th>Rank</th><th>Officer</th><th>Position</th><th>Tasks</th><th>Points</th></tr>
      ${Object.values(totals).sort((a, b) => b.pts - a.pts).map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.full_name)}</td><td>${esc(x.position)}</td><td>${x.n}</td><td>${x.pts}</td></tr>`).join('')}</table></div>`;
  },
  async Announcements() {
    const rows = await run(db.from('announcements').select('*, by:profiles(full_name)').order('created_at', { ascending: false }));
    const can = ['admin', 'adviser', 'president'].includes(role());
    view.innerHTML = '<h1>Announcements</h1>' + (can ? `<form class="box" id="ann">${field('title', 'Title')}<label>Content<textarea name="content" required></textarea></label>
      <label>Priority<select name="priority">${options(['Normal', 'Important', 'Urgent'].map(p => [p, p]))}</select></label><button>Publish</button></form>` : '') +
      rows.map(a => `<div class="box"><h3>${esc(a.title)} <span class="tag">${esc(a.priority)}</span></h3><p>${esc(a.content)}</p><small>${esc(a.by.full_name)}, ${when(a.created_at)}</small></div>`).join('');
    if (can) onSubmit('ann', async a => { await run(db.from('announcements').insert(a)); render(); });
  },
  async Notifications() {
    const rows = await run(db.from('notifications').select().order('created_at', { ascending: false }).limit(50));
    view.innerHTML = '<h1>Notifications</h1><button id="allow">Allow reminders</button>' +
      rows.map(n => `<div class="box">${esc(n.message)}<br><small>${when(n.created_at)}</small></div>`).join('');
    document.getElementById('allow').onclick = () => Notification.requestPermission();
  },
  async Accounts() {
    const rows = await run(db.from('profiles').select().neq('id', me.id).order('status', { ascending: false }));
    view.innerHTML = '<h1>Accounts</h1>' + rows.map(p => `<div class="box"><b>${esc(p.full_name)}</b>, ${esc(p.position)} (${p.status}, ${p.role})<br>
      ${[['active', 'Approve / activate'], ['rejected', 'Reject'], ['inactive', 'Deactivate']].map(([s, l]) => `<button data-id="${p.id}" data-s="${s}">${l}</button>`).join('')}</div>`).join('');
    view.querySelectorAll('[data-s]').forEach(b => b.onclick = async () => {
      const p = rows.find(r => r.id === b.dataset.id);
      await run(db.from('profiles').update({ status: b.dataset.s, role: p.position === 'Adviser' ? 'adviser' : p.role }).eq('id', p.id));
      render();
    });
  }
};

// Deadline reminders while the app is open (within the next 24 hours, once per task)
const reminded = new Set();
setInterval(async () => {
  if (me?.status !== 'active') return;
  for (const t of await getTasks()) {
    const left = new Date(t.deadline) - Date.now();
    if (t.assigned_to !== me.id || t.status === 'Completed' || left < 0 || left > 864e5 || reminded.has(t.id)) continue;
    reminded.add(t.id);
    const msg = `${t.title} is due ${when(t.deadline)}`;
    window.Notification?.permission === 'granted' ? new Notification('Task reminder', { body: msg }) : alert(msg);
  }
}, 60000);

db.auth.onAuthStateChange(async event => {
  if (event !== 'PASSWORD_RECOVERY') return;
  const password = prompt('New password');
  if (password) await run(db.auth.updateUser({ password }));
});
start();
