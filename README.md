# Elite Imports Web

Aplicativo web para gestão de vendas de carros importados por indicação, com frontend Bootstrap clean em estilo macOS.

## Requisitos implementados

- RF1: Controle de acesso por função do funcionário (`admin`, `gerente`, `vendedor`).
- RF3: CRUD completo de veículos.
- RF4: CRUD completo de funcionários (restrito a `admin`).
- RNF1: Base para disponibilidade 24h (`/healthz`, reinício automático via PM2/Docker, desligamento gracioso).

## Stack

- Node.js + Express
- SQLite (`better-sqlite3`)
- EJS
- Bootstrap 5 + CSS custom

## Como executar

```bash
npm install
npm start
```

Acesse em `http://localhost:3000`.

Login inicial:

- E-mail: `admin@eliteimports.com`
- Senha: `admin123`

## Observações de operação 24h

- Endpoint de saúde: `GET /healthz`
- Config PM2: `ecosystem.config.cjs`
- Config Docker com `restart: always`: `docker-compose.yml`

PM2 (opcional):

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
```
