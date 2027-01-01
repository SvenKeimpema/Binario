let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('The app has stopped. Start it again and reload this page.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && !path.startsWith('/api/auth/') && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new Error(typeof body.detail === 'string' ? body.detail : 'Something went wrong. Try again.');
  }
  return response;
}

const send = (path, body, options = {}) => request(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...options,
});
const json = async (promise) => (await promise).json();

export const api = {
  me: () => json(request('/api/auth/me')),
  register: (username, password, display_name, lang) => json(send('/api/auth/register', { username, password, display_name, lang })),
  login: (username, password) => json(send('/api/auth/login', { username, password })),
  logout: () => json(send('/api/auth/logout', {})),
  changePassword: (current_password, new_password) => json(send('/api/auth/password', { current_password, new_password })),
  course: (lang) => json(request(`/api/course?lang=${lang}`)),
  state: () => json(request('/api/state')),
  health: () => json(request('/api/health')),
  phone: () => json(request('/api/phone')),
  progress: (unit, step, score) => json(send('/api/progress', { unit, step, score })),
  roundProgress: (unit, step, round_key, score) => json(send('/api/progress/round', { unit, step, round_key, score })),
  backup: () => json(request('/api/backup')),
  restoreBackup: (backup, mode = 'merge') => json(send('/api/backup/restore', { backup, mode })),
  settings: (values) => json(send('/api/settings', values)),
  // `learned`: just practised in a lesson, so the first review is tomorrow instead of today.
  addCards: (words, unit, source, learned = false) => json(send('/api/cards', { words, unit, source, learned })),
  updateCard: (id, it, en) => json(request(`/api/cards/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ it, en }),
  })),
  review: (id, grade) => json(send(`/api/cards/${id}/review`, { grade })),
  deleteCard: (id) => json(request(`/api/cards/${id}`, { method: 'DELETE' })),
  stt: (blob) => json(request('/api/stt', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob,
  })),
  tts: async (text, slow, signal) => (await send('/api/tts', { text, slow }, { signal })).blob(),
  chat: (body, signal) => send('/api/chat', body, { signal }),
  hint: (body) => json(send('/api/hint', body)),
  feedback: (text, context) => json(send('/api/feedback', { text, context })),
  lookup: (text, context) => json(send('/api/lookup', { text, context })),
  translate: (text) => json(send('/api/translate', { text })),
  moreWords: (unit) => json(send('/api/more-words', { unit })),
};
