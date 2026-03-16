const path = require('path');
const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-this-secret-in-production';
const dbPath = path.join(__dirname, 'data', 'app.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('admin', 'gerente', 'vendedor')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  year INTEGER NOT NULL,
  price REAL NOT NULL,
  vin TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('disponivel', 'reservado', 'vendido')) DEFAULT 'disponivel',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

const hasUsers = db.prepare('SELECT COUNT(*) AS total FROM employees').get().total;
if (!hasUsers) {
  const hash = bcrypt.hashSync('admin123', 10);
  db.prepare(`
    INSERT INTO employees (name, email, role, password_hash, active)
    VALUES (?, ?, 'admin', ?, 1)
  `).run('Administrador', 'admin@eliteimports.com', hash);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 8 * 60 * 60 * 1000,
    },
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});

function setFlash(req, type, text) {
  req.session.flash = { type, text };
}

function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  return next();
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.redirect('/login');
    }
    if (!roles.includes(req.session.user.role)) {
      return res.status(403).render('error', {
        title: 'Acesso negado',
        message: 'Sua função não possui acesso a este recurso.',
      });
    }
    return next();
  };
}

app.get('/healthz', (req, res) => {
  res.status(200).json({
    status: 'ok',
    uptime_seconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  return res.redirect('/login');
});

app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  return res.render('login', { title: 'Entrar', error: null });
});

app.post('/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  const user = db
    .prepare('SELECT id, name, email, role, password_hash, active FROM employees WHERE email = ?')
    .get(email);

  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).render('login', {
      title: 'Entrar',
      error: 'Credenciais inválidas.',
    });
  }

  req.session.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  return res.redirect('/dashboard');
});

app.post('/logout', requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

app.get('/dashboard', requireAuth, (req, res) => {
  const vehicleCount = db.prepare('SELECT COUNT(*) AS total FROM vehicles').get().total;
  const employeeCount = db.prepare('SELECT COUNT(*) AS total FROM employees').get().total;

  return res.render('dashboard', {
    title: 'Painel',
    vehicleCount,
    employeeCount,
  });
});

app.get('/employees', requireRoles('admin'), (req, res) => {
  const employees = db
    .prepare('SELECT id, name, email, role, active, created_at FROM employees ORDER BY id DESC')
    .all();
  return res.render('employees/index', {
    title: 'Funcionários',
    employees,
  });
});

app.get('/employees/new', requireRoles('admin'), (req, res) => {
  return res.render('employees/form', {
    title: 'Novo funcionário',
    employee: null,
    error: null,
  });
});

app.post('/employees', requireRoles('admin'), (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const role = String(req.body.role || 'vendedor');
  const password = String(req.body.password || '');
  const active = req.body.active === 'on' ? 1 : 0;

  if (!name || !email || !password) {
    return res.status(400).render('employees/form', {
      title: 'Novo funcionário',
      employee: { name, email, role, active },
      error: 'Preencha nome, e-mail e senha.',
    });
  }

  if (!['admin', 'gerente', 'vendedor'].includes(role)) {
    return res.status(400).render('employees/form', {
      title: 'Novo funcionário',
      employee: { name, email, role, active },
      error: 'Função inválida.',
    });
  }

  try {
    const passwordHash = bcrypt.hashSync(password, 10);
    db.prepare(
      'INSERT INTO employees (name, email, role, password_hash, active) VALUES (?, ?, ?, ?, ?)'
    ).run(name, email, role, passwordHash, active);
    setFlash(req, 'success', 'Funcionário criado com sucesso.');
    return res.redirect('/employees');
  } catch (error) {
    const message = String(error.message || '').includes('UNIQUE')
      ? 'Já existe um usuário com este e-mail.'
      : 'Não foi possível criar o funcionário.';
    return res.status(400).render('employees/form', {
      title: 'Novo funcionário',
      employee: { name, email, role, active },
      error: message,
    });
  }
});

app.get('/employees/:id/edit', requireRoles('admin'), (req, res) => {
  const id = Number(req.params.id);
  const employee = db
    .prepare('SELECT id, name, email, role, active FROM employees WHERE id = ?')
    .get(id);

  if (!employee) {
    return res.status(404).render('error', {
      title: 'Não encontrado',
      message: 'Funcionário não encontrado.',
    });
  }

  return res.render('employees/form', {
    title: 'Editar funcionário',
    employee,
    error: null,
  });
});

app.post('/employees/:id/update', requireRoles('admin'), (req, res) => {
  const id = Number(req.params.id);
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const role = String(req.body.role || 'vendedor');
  const password = String(req.body.password || '');
  const active = req.body.active === 'on' ? 1 : 0;

  if (!name || !email) {
    return res.status(400).render('employees/form', {
      title: 'Editar funcionário',
      employee: { id, name, email, role, active },
      error: 'Nome e e-mail são obrigatórios.',
    });
  }

  if (req.session.user.id === id && active === 0) {
    return res.status(400).render('employees/form', {
      title: 'Editar funcionário',
      employee: { id, name, email, role, active },
      error: 'Você não pode desativar sua própria conta.',
    });
  }

  try {
    if (password) {
      const passwordHash = bcrypt.hashSync(password, 10);
      db.prepare(
        'UPDATE employees SET name = ?, email = ?, role = ?, password_hash = ?, active = ? WHERE id = ?'
      ).run(name, email, role, passwordHash, active, id);
    } else {
      db.prepare('UPDATE employees SET name = ?, email = ?, role = ?, active = ? WHERE id = ?').run(
        name,
        email,
        role,
        active,
        id
      );
    }

    setFlash(req, 'success', 'Funcionário atualizado com sucesso.');
    return res.redirect('/employees');
  } catch (error) {
    const message = String(error.message || '').includes('UNIQUE')
      ? 'Já existe um usuário com este e-mail.'
      : 'Não foi possível atualizar o funcionário.';
    return res.status(400).render('employees/form', {
      title: 'Editar funcionário',
      employee: { id, name, email, role, active },
      error: message,
    });
  }
});

app.post('/employees/:id/delete', requireRoles('admin'), (req, res) => {
  const id = Number(req.params.id);

  if (req.session.user.id === id) {
    setFlash(req, 'danger', 'Você não pode remover sua própria conta.');
    return res.redirect('/employees');
  }

  db.prepare('DELETE FROM employees WHERE id = ?').run(id);
  setFlash(req, 'success', 'Funcionário removido com sucesso.');
  return res.redirect('/employees');
});

app.get('/vehicles', requireAuth, (req, res) => {
  const vehicles = db
    .prepare('SELECT id, brand, model, year, price, vin, status, created_at FROM vehicles ORDER BY id DESC')
    .all();

  return res.render('vehicles/index', {
    title: 'Veículos',
    vehicles,
  });
});

app.get('/vehicles/new', requireRoles('admin', 'gerente'), (req, res) => {
  return res.render('vehicles/form', {
    title: 'Novo veículo',
    vehicle: null,
    error: null,
  });
});

app.post('/vehicles', requireRoles('admin', 'gerente'), (req, res) => {
  const brand = String(req.body.brand || '').trim();
  const model = String(req.body.model || '').trim();
  const year = Number(req.body.year || 0);
  const price = Number(req.body.price || 0);
  const vin = String(req.body.vin || '').trim().toUpperCase();
  const status = String(req.body.status || 'disponivel');
  const notes = String(req.body.notes || '').trim();

  if (!brand || !model || !year || !price || !vin) {
    return res.status(400).render('vehicles/form', {
      title: 'Novo veículo',
      vehicle: { brand, model, year, price, vin, status, notes },
      error: 'Preencha todos os campos obrigatórios.',
    });
  }

  if (!['disponivel', 'reservado', 'vendido'].includes(status)) {
    return res.status(400).render('vehicles/form', {
      title: 'Novo veículo',
      vehicle: { brand, model, year, price, vin, status, notes },
      error: 'Status inválido.',
    });
  }

  try {
    db.prepare(
      'INSERT INTO vehicles (brand, model, year, price, vin, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(brand, model, year, price, vin, status, notes || null);

    setFlash(req, 'success', 'Veículo cadastrado com sucesso.');
    return res.redirect('/vehicles');
  } catch (error) {
    const message = String(error.message || '').includes('UNIQUE')
      ? 'Já existe um veículo com este VIN.'
      : 'Não foi possível cadastrar o veículo.';
    return res.status(400).render('vehicles/form', {
      title: 'Novo veículo',
      vehicle: { brand, model, year, price, vin, status, notes },
      error: message,
    });
  }
});

app.get('/vehicles/:id/edit', requireRoles('admin', 'gerente'), (req, res) => {
  const id = Number(req.params.id);
  const vehicle = db
    .prepare('SELECT id, brand, model, year, price, vin, status, notes FROM vehicles WHERE id = ?')
    .get(id);

  if (!vehicle) {
    return res.status(404).render('error', {
      title: 'Não encontrado',
      message: 'Veículo não encontrado.',
    });
  }

  return res.render('vehicles/form', {
    title: 'Editar veículo',
    vehicle,
    error: null,
  });
});

app.post('/vehicles/:id/update', requireRoles('admin', 'gerente'), (req, res) => {
  const id = Number(req.params.id);
  const brand = String(req.body.brand || '').trim();
  const model = String(req.body.model || '').trim();
  const year = Number(req.body.year || 0);
  const price = Number(req.body.price || 0);
  const vin = String(req.body.vin || '').trim().toUpperCase();
  const status = String(req.body.status || 'disponivel');
  const notes = String(req.body.notes || '').trim();

  if (!brand || !model || !year || !price || !vin) {
    return res.status(400).render('vehicles/form', {
      title: 'Editar veículo',
      vehicle: { id, brand, model, year, price, vin, status, notes },
      error: 'Preencha todos os campos obrigatórios.',
    });
  }

  try {
    db.prepare(
      `UPDATE vehicles
       SET brand = ?, model = ?, year = ?, price = ?, vin = ?, status = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(brand, model, year, price, vin, status, notes || null, id);

    setFlash(req, 'success', 'Veículo atualizado com sucesso.');
    return res.redirect('/vehicles');
  } catch (error) {
    const message = String(error.message || '').includes('UNIQUE')
      ? 'Já existe um veículo com este VIN.'
      : 'Não foi possível atualizar o veículo.';
    return res.status(400).render('vehicles/form', {
      title: 'Editar veículo',
      vehicle: { id, brand, model, year, price, vin, status, notes },
      error: message,
    });
  }
});

app.post('/vehicles/:id/delete', requireRoles('admin', 'gerente'), (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
  setFlash(req, 'success', 'Veículo removido com sucesso.');
  return res.redirect('/vehicles');
});

app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Página não encontrada',
    message: 'A página solicitada não existe.',
  });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Servidor ativo em http://${HOST}:${PORT}`);
});

function shutdown(signal) {
  console.log(`[${signal}] Encerrando servidor...`);
  server.close(() => {
    console.log('Servidor encerrado com segurança.');
    process.exit(0);
  });

  setTimeout(() => {
    console.error('Forçando encerramento após timeout.');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});
