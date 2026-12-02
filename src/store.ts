type Role = 'admin' | 'user';
type RadioStatus = 'Recebido' | 'Enviado' | 'Retornado' | 'Devolvido' | 'Descarte';

interface User {
  id: string;
  username: string;
  role: Role;
  salt: string;
  passwordHash: string;
}

interface Gra {
  id: string;
  numero_gra: string;
  data_criacao: string;
  status: string;
  data_orcamento: string | null;
}

interface Radio {
  id: string;
  gra_id: string;
  patrimonio: string;
  num_serie: string;
  modelo: string;
  centro_custo: string;
  usuario_solicitante: string;
  num_chamado: string;
  valor_reparo: number;
  valor_novo: number;
  laudo_texto: string;
  laudo_pdf_path: string | null;
  os_prestadora: string;
  status: RadioStatus;
}

interface DatabaseState {
  users: User[];
  gras: Gra[];
  radios: Radio[];
}

interface SessionUser {
  id: string;
  username: string;
  role: Role;
}

interface StoredAttachment {
  filename: string;
  blob: Blob;
}

const DATABASE_NAME = 'radio-manager-static';
const DATABASE_VERSION = 1;
const STATE_KEY = 'app-state';
const MAX_UPLOAD_BYTES = 16 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg']);
const EMPTY_STATE: DatabaseState = { users: [], gras: [], radios: [] };

function createId(): string {
  return crypto.randomUUID();
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(value: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(value.length / 2));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(salt), iterations: 310_000, hash: 'SHA-256' },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function publicUser(user: User): SessionUser {
  return { id: user.id, username: user.username, role: user.role };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseBody<T>(options: RequestInit): T {
  if (typeof options.body !== 'string') throw new Error('Corpo JSON inválido.');
  return JSON.parse(options.body) as T;
}

class LocalStore {
  private databasePromise?: Promise<IDBDatabase>;

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        database.createObjectStore('state', { keyPath: 'key' });
        database.createObjectStore('attachments', { keyPath: 'filename' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Falha ao abrir o armazenamento local.'));
    });
    return this.databasePromise;
  }

  private async getState(): Promise<DatabaseState> {
    const database = await this.openDatabase();
    return new Promise((resolve, reject) => {
      const request = database.transaction('state', 'readonly').objectStore('state').get(STATE_KEY);
      request.onsuccess = () => resolve(request.result?.value ?? structuredClone(EMPTY_STATE));
      request.onerror = () => reject(request.error ?? new Error('Falha ao ler os dados locais.'));
    });
  }

  private async saveState(state: DatabaseState): Promise<void> {
    const database = await this.openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('state', 'readwrite');
      transaction.objectStore('state').put({ key: STATE_KEY, value: state });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Falha ao salvar os dados locais.'));
    });
  }

  private async getAttachment(filename: string): Promise<StoredAttachment | undefined> {
    const database = await this.openDatabase();
    return new Promise((resolve, reject) => {
      const request = database.transaction('attachments', 'readonly').objectStore('attachments').get(filename);
      request.onsuccess = () => resolve(request.result as StoredAttachment | undefined);
      request.onerror = () => reject(request.error ?? new Error('Falha ao ler o anexo.'));
    });
  }

  private async saveAttachment(attachment: StoredAttachment): Promise<void> {
    const database = await this.openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('attachments', 'readwrite');
      transaction.objectStore('attachments').put(attachment);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Falha ao salvar o anexo.'));
    });
  }

  private async deleteAttachments(filenames: string[]): Promise<void> {
    if (!filenames.length) return;
    const database = await this.openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('attachments', 'readwrite');
      const store = transaction.objectStore('attachments');
      filenames.forEach((filename) => store.delete(filename));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Falha ao excluir anexos.'));
    });
  }

  async needsInitialAdmin(): Promise<boolean> {
    return (await this.getState()).users.length === 0;
  }

  async createInitialAdmin(username: string, password: string): Promise<{ token: string; user: SessionUser }> {
    if (!username || !password) throw new Error('Preencha usuário e senha.');
    const state = await this.getState();
    if (state.users.length) throw new Error('Já existe um usuário cadastrado neste navegador.');
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const user: User = {
      id: createId(),
      username,
      role: 'admin',
      salt,
      passwordHash: await hashPassword(password, salt),
    };
    state.users.push(user);
    await this.saveState(state);
    const token = `${createId()}|${user.id}`;
    return { token, user: publicUser(user) };
  }

  private async currentUser(token: string | null): Promise<SessionUser | null> {
    if (!token) return null;
    const userId = token.split('|')[1];
    if (!userId) return null;
    const user = (await this.getState()).users.find((candidate) => candidate.id === userId);
    return user ? publicUser(user) : null;
  }

  private async authorized(options: RequestInit): Promise<SessionUser | null> {
    const headers = new Headers(options.headers);
    const token = headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null;
    return this.currentUser(token);
  }

  private async login(body: { username?: string; password?: string }): Promise<Response> {
    const state = await this.getState();
    const user = state.users.find((candidate) => candidate.username.toLowerCase() === body.username?.toLowerCase());
    if (!user || (await hashPassword(body.password ?? '', user.salt)) !== user.passwordHash) {
      return jsonResponse({ error: 'Credenciais inválidas' }, 401);
    }
    return jsonResponse({ token: `${createId()}|${user.id}`, user: publicUser(user) });
  }

  private async dashboard(): Promise<Response> {
    const state = await this.getState();
    return jsonResponse({
      gras_ativas: state.gras.filter((gra) => gra.status !== 'Finalizada').length,
      gras_finalizadas: state.gras.filter((gra) => gra.status === 'Finalizada').length,
      radios_recebidos: state.radios.filter((radio) => radio.status === 'Recebido').length,
      radios_enviados: state.radios.filter((radio) => radio.status === 'Enviado').length,
      radios_retornados: state.radios.filter((radio) => radio.status === 'Retornado').length,
      radios_devolvidos: state.radios.filter((radio) => radio.status === 'Devolvido').length,
      radios_descarte: state.radios.filter((radio) => radio.status === 'Descarte').length,
    });
  }

  private async search(query: string): Promise<Response> {
    const state = await this.getState();
    const normalized = query.toLowerCase();
    const clean = normalized.replace(/[ _]/g, '');
    const gras = state.gras
      .filter((gra) => String(gra.numero_gra).toLowerCase().replace(/[ _]/g, '').includes(clean))
      .map((gra) => ({ ...gra, qtd_radios: state.radios.filter((radio) => radio.gra_id === gra.id).length }));
    const radios = state.radios.flatMap((radio) => {
      const parent = state.gras.find((gra) => gra.id === radio.gra_id);
      const graNumber = parent?.numero_gra ?? '';
      const matches = (clean && graNumber.toLowerCase().replace(/[ _]/g, '').includes(clean))
        || [radio.patrimonio, radio.num_serie, radio.usuario_solicitante, radio.num_chamado, radio.os_prestadora]
          .some((value) => String(value).toLowerCase().includes(normalized));
      return matches ? [{ ...radio, numero_gra: graNumber || 'S/ GRA' }] : [];
    });
    return jsonResponse({ gras, radios });
  }

  private async listGras(): Promise<Response> {
    const state = await this.getState();
    return jsonResponse(state.gras
      .map((gra) => ({ ...gra, qtd_radios: state.radios.filter((radio) => radio.gra_id === gra.id).length }))
      .sort((left, right) => right.data_criacao.localeCompare(left.data_criacao)));
  }

  private async listRadios(graId?: string, status?: string): Promise<Response> {
    const state = await this.getState();
    const radios = state.radios
      .filter((radio) => !graId || radio.gra_id === graId)
      .filter((radio) => !status || radio.status === status)
      .map((radio) => ({
        ...radio,
        ...(graId ? {} : { numero_gra: state.gras.find((gra) => gra.id === radio.gra_id)?.numero_gra ?? 'S/ GRA' }),
      }));
    return jsonResponse(radios);
  }

  private async createGra(body: Partial<Gra>): Promise<Response> {
    const state = await this.getState();
    const gra: Gra = {
      id: createId(),
      numero_gra: body.numero_gra ?? '',
      data_criacao: body.data_criacao || new Date().toISOString().slice(0, 10),
      status: 'Criada',
      data_orcamento: null,
    };
    state.gras.push(gra);
    await this.saveState(state);
    return jsonResponse(gra, 201);
  }

  private async updateGra(id: string, body: Partial<Gra>): Promise<Response> {
    const state = await this.getState();
    const gra = state.gras.find((item) => item.id === id);
    if (!gra) return jsonResponse({ error: 'GRA não encontrada' }, 404);
    if (body.numero_gra !== undefined) gra.numero_gra = body.numero_gra;
    if (body.data_criacao !== undefined) gra.data_criacao = body.data_criacao;
    if (body.data_orcamento !== undefined) gra.data_orcamento = body.data_orcamento;
    await this.saveState(state);
    return jsonResponse(gra);
  }

  private async deleteGra(id: string): Promise<Response> {
    const state = await this.getState();
    if (!state.gras.some((gra) => gra.id === id)) return jsonResponse({ error: 'GRA não encontrada' }, 404);
    const radios = state.radios.filter((radio) => radio.gra_id === id);
    await this.deleteAttachments(radios.map((radio) => radio.laudo_pdf_path).filter((value): value is string => !!value));
    state.gras = state.gras.filter((gra) => gra.id !== id);
    state.radios = state.radios.filter((radio) => radio.gra_id !== id);
    await this.saveState(state);
    return jsonResponse({ message: 'GRA excluída' });
  }

  private async createRadio(body: Partial<Radio>): Promise<Response> {
    const state = await this.getState();
    const radio: Radio = {
      id: createId(),
      gra_id: body.gra_id ?? '',
      patrimonio: body.patrimonio ?? '',
      num_serie: body.num_serie ?? '',
      modelo: body.modelo ?? '',
      centro_custo: body.centro_custo ?? '',
      usuario_solicitante: body.usuario_solicitante ?? '',
      num_chamado: body.num_chamado ?? '',
      valor_reparo: Number(body.valor_reparo) || 0,
      valor_novo: Number(body.valor_novo) || 0,
      laudo_texto: '',
      laudo_pdf_path: null,
      os_prestadora: body.os_prestadora ?? '',
      status: 'Recebido',
    };
    state.radios.push(radio);
    await this.saveState(state);
    return jsonResponse(radio, 201);
  }

  private async updateRadio(id: string, body: Partial<Radio>): Promise<Response> {
    const state = await this.getState();
    const radio = state.radios.find((item) => item.id === id);
    if (!radio) return jsonResponse({ error: 'Rádio não encontrado' }, 404);
    if (body.status) radio.status = body.status;
    if (body.laudo_texto !== undefined) radio.laudo_texto = body.laudo_texto;
    if (body.laudo_pdf_path !== undefined) radio.laudo_pdf_path = body.laudo_pdf_path;
    if (body.valor_reparo !== undefined) radio.valor_reparo = Number(body.valor_reparo) || 0;
    if (body.valor_novo !== undefined) radio.valor_novo = Number(body.valor_novo) || 0;
    if (body.os_prestadora !== undefined) radio.os_prestadora = body.os_prestadora;
    if (body.patrimonio !== undefined) radio.patrimonio = body.patrimonio;
    if (body.num_serie !== undefined) radio.num_serie = body.num_serie;
    if (body.modelo !== undefined) radio.modelo = body.modelo;
    if (body.centro_custo !== undefined) radio.centro_custo = body.centro_custo;
    if (body.usuario_solicitante !== undefined) radio.usuario_solicitante = body.usuario_solicitante;
    if (body.num_chamado !== undefined) radio.num_chamado = body.num_chamado;
    this.updateGraStatus(state, radio.gra_id);
    await this.saveState(state);
    return jsonResponse(radio);
  }

  private updateGraStatus(state: DatabaseState, graId: string): void {
    const radios = state.radios.filter((radio) => radio.gra_id === graId);
    if (!radios.length) return;
    const gra = state.gras.find((item) => item.id === graId);
    if (!gra) return;
    if (radios.every((radio) => ['Retornado', 'Devolvido', 'Descarte'].includes(radio.status))) {
      gra.status = 'Finalizada';
    } else if (gra.status === 'Finalizada') {
      gra.status = 'Em Andamento';
    }
  }

  private async listUsers(): Promise<Response> {
    return jsonResponse((await this.getState()).users.map(publicUser));
  }

  private async createUser(body: { username?: string; password?: string; role?: Role }): Promise<Response> {
    if (!body.username || !body.password || !['admin', 'user'].includes(body.role ?? 'user')) {
      return jsonResponse({ error: 'Dados de usuário inválidos' }, 400);
    }
    const state = await this.getState();
    if (state.users.some((user) => user.username.toLowerCase() === body.username?.toLowerCase())) {
      return jsonResponse({ error: 'Usuário já existe' }, 400);
    }
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const user: User = {
      id: createId(),
      username: body.username,
      role: body.role ?? 'user',
      salt,
      passwordHash: await hashPassword(body.password, salt),
    };
    state.users.push(user);
    await this.saveState(state);
    return jsonResponse(publicUser(user), 201);
  }

  private async updateUser(id: string, body: { password?: string; role?: Role }): Promise<Response> {
    const state = await this.getState();
    const user = state.users.find((item) => item.id === id);
    if (!user) return jsonResponse({ error: 'Usuário não encontrado' }, 404);
    if (body.role && ['admin', 'user'].includes(body.role)) user.role = body.role;
    if (body.password) {
      user.salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
      user.passwordHash = await hashPassword(body.password, user.salt);
    }
    await this.saveState(state);
    return jsonResponse(publicUser(user));
  }

  private async deleteUser(id: string): Promise<Response> {
    const state = await this.getState();
    const initialLength = state.users.length;
    state.users = state.users.filter((user) => user.id !== id);
    if (state.users.length === initialLength) return jsonResponse({ error: 'Usuário não encontrado' }, 404);
    await this.saveState(state);
    return jsonResponse({ message: 'Usuário excluído' });
  }

  private async upload(radioId: string, body: FormData): Promise<Response> {
    const file = body.get('file');
    if (!(file instanceof File) || !file.name) return jsonResponse({ error: 'Nenhum arquivo enviado' }, 400);
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.has(extension)) return jsonResponse({ error: 'Tipo de arquivo não permitido' }, 400);
    if (file.size > MAX_UPLOAD_BYTES) return jsonResponse({ error: 'Arquivo excede o limite de 16 MB' }, 413);
    const state = await this.getState();
    const radio = state.radios.find((item) => item.id === radioId);
    if (!radio) return jsonResponse({ error: 'Rádio não encontrado' }, 404);
    const filename = `${radioId}.${extension}`;
    await this.saveAttachment({ filename, blob: file });
    radio.laudo_pdf_path = filename;
    await this.saveState(state);
    return jsonResponse({ message: 'Arquivo salvo com sucesso', radio });
  }

  async request(path: string, options: RequestInit = {}): Promise<Response> {
    const url = new URL(path, window.location.origin);
    const route = url.pathname;
    const method = options.method?.toUpperCase() ?? 'GET';

    if (route === '/api/login' && method === 'POST') {
      return this.login(parseBody(options));
    }

    const adminOnly = route === '/api/users' || route.startsWith('/api/users/');
    const user = await this.authorized(options);
    if (!user) return jsonResponse({ error: 'Autenticação necessária' }, 401);
    if (adminOnly && user.role !== 'admin') {
      return jsonResponse({ error: 'Acesso restrito a administradores' }, 403);
    }

    if (route === '/api/dashboard' && method === 'GET') return this.dashboard();
    if (route === '/api/search' && method === 'GET') return this.search(url.searchParams.get('q') ?? '');
    if (route === '/api/gras' && method === 'GET') return this.listGras();
    if (route === '/api/gras' && method === 'POST') return this.createGra(parseBody(options));

    const graRadios = route.match(/^\/api\/gras\/([^/]+)\/radios$/);
    if (graRadios && method === 'GET') return this.listRadios(decodeURIComponent(graRadios[1]));
    const graMatch = route.match(/^\/api\/gras\/([^/]+)$/);
    if (graMatch && method === 'PUT') return this.updateGra(decodeURIComponent(graMatch[1]), parseBody(options));
    if (graMatch && method === 'DELETE') return this.deleteGra(decodeURIComponent(graMatch[1]));

    if (route === '/api/radios' && method === 'GET') return this.listRadios(undefined, url.searchParams.get('status') ?? undefined);
    if (route === '/api/radios' && method === 'POST') return this.createRadio(parseBody(options));
    const uploadMatch = route.match(/^\/api\/radios\/([^/]+)\/upload$/);
    if (uploadMatch && method === 'POST' && options.body instanceof FormData) {
      return this.upload(decodeURIComponent(uploadMatch[1]), options.body);
    }
    const radioMatch = route.match(/^\/api\/radios\/([^/]+)$/);
    if (radioMatch && method === 'PUT') return this.updateRadio(decodeURIComponent(radioMatch[1]), parseBody(options));

    const userMatch = route.match(/^\/api\/users\/([^/]+)$/);
    if (route === '/api/users' && method === 'GET') return this.listUsers();
    if (route === '/api/users' && method === 'POST') return this.createUser(parseBody(options));
    if (userMatch && method === 'PUT') return this.updateUser(decodeURIComponent(userMatch[1]), parseBody(options));
    if (userMatch && method === 'DELETE') return this.deleteUser(decodeURIComponent(userMatch[1]));

    const downloadMatch = route.match(/^\/api\/uploads\/([^/]+)$/);
    if (downloadMatch && method === 'GET') {
      const attachment = await this.getAttachment(decodeURIComponent(downloadMatch[1]));
      return attachment
        ? new Response(attachment.blob, { headers: { 'Content-Type': attachment.blob.type || 'application/octet-stream' } })
        : jsonResponse({ error: 'Arquivo não encontrado' }, 404);
    }
    return jsonResponse({ error: 'Rota não encontrada' }, 404);
  }
}

export const localStore = new LocalStore();
