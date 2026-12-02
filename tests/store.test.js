import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

globalThis.window = { location: { origin: 'https://example.test' } };

let localStore;

before(async () => {
  ({ localStore } = await import('../src/store.ts'));
});

test('local browser workflow supports accounts, GRAs, radios, and attachments', async () => {
  assert.equal(await localStore.needsInitialAdmin(), true);
  const { token } = await localStore.createInitialAdmin('admin', 'password-123');
  const adminHeaders = { Authorization: `Bearer ${token}` };

  const login = await localStore.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'password-123' }),
  });
  assert.equal(login.status, 200);
  assert.equal((await localStore.needsInitialAdmin()), false);

  const createGra = await localStore.request('/api/gras', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ numero_gra: 'GRA-100', data_criacao: '2026-12-01' }),
  });
  const gra = await createGra.json();
  assert.equal(createGra.status, 201);

  const createRadio = await localStore.request('/api/radios', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ gra_id: gra.id, patrimonio: 'P-100', valor_novo: 1000 }),
  });
  const radio = await createRadio.json();

  const upload = new FormData();
  upload.append('file', new File(['laudo'], 'laudo.pdf', { type: 'application/pdf' }));
  const uploadResponse = await localStore.request(`/api/radios/${radio.id}/upload`, {
    method: 'POST',
    headers: adminHeaders,
    body: upload,
  });
  assert.equal(uploadResponse.status, 200);

  const download = await localStore.request(`/api/uploads/${radio.id}.pdf`, {
    headers: adminHeaders,
  });
  assert.equal(await download.text(), 'laudo');

  await localStore.request(`/api/radios/${radio.id}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ status: 'Retornado' }),
  });
  const gras = await localStore.request('/api/gras', { headers: adminHeaders }).then((response) => response.json());
  assert.equal(gras[0].status, 'Finalizada');

  const createUser = await localStore.request('/api/users', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ username: 'tecnico', password: 'password-456', role: 'user' }),
  });
  assert.equal(createUser.status, 201);
  const technician = await localStore.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'tecnico', password: 'password-456' }),
  }).then((response) => response.json());
  const forbidden = await localStore.request('/api/users', {
    headers: { Authorization: `Bearer ${technician.token}` },
  });
  assert.equal(forbidden.status, 403);
});
