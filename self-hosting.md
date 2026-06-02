# Self-Hosting HMM Maintenance Ops

This guide covers deploying the CMMS dashboard on your own infrastructure, independent of Netlify.

## Prerequisites

- **Node.js 22+** (or Docker)
- **PostgreSQL 14+**
- (Optional) **Anthropic API key** for AI chat

## Quick Start with Docker Compose

The fastest way to get running:

```bash
# Clone the repo
git clone <your-repo-url>
cd hmm-maintenance-ops

# (Optional) Set your Anthropic API key for AI chat
export ANTHROPIC_API_KEY=sk-ant-...

# Start PostgreSQL + the app
docker compose up -d

# Open http://localhost:3000
```

Docker Compose will:
- Start a PostgreSQL 16 database
- Build and run the Node.js server
- Auto-create all database tables on first boot
- Expose the app on port 3000

### Stop / Restart

```bash
docker compose down        # stop
docker compose up -d       # start
docker compose logs -f app # view logs
```

Data persists in a Docker volume (`pgdata`). To reset everything:
```bash
docker compose down -v  # removes the database volume too
```

## Manual Setup (No Docker)

### 1. Install dependencies

```bash
npm install
```

### 2. Set up PostgreSQL

Create a database:
```bash
createdb hmm_maintenance
```

Initialize the schema:
```bash
export DATABASE_URL=postgresql://user:pass@localhost:5432/hmm_maintenance
psql $DATABASE_URL -f schema.sql
```

### 3. Configure environment

```bash
cp .env.example .env
# Edit .env with your database URL and optional API key
```

### 4. Run the server

```bash
npm start
# or for development with auto-reload:
npm run dev
```

The app will be available at `http://localhost:3000`.

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | - | PostgreSQL connection string |
| `PORT` | No | `3000` | HTTP server port |
| `ADMIN_EMAIL` | No | `jay.graceffo@icloud.com` | Primary admin email |
| `ANTHROPIC_API_KEY` | No | - | Enables AI chat feature |

## Seed Data

After first launch, seed the admin account and sample data by calling:

```bash
# Seed admin user
curl -X POST http://localhost:3000/api/auth/seed-admin

# (Optional) Seed sample data — POST your data.js contents
curl -X POST http://localhost:3000/api/seed \
  -H "Content-Type: application/json" \
  -d @seed-data.json
```

Or log in with the default admin credentials:
- Email: `jay.graceffo@icloud.com`
- Password: `Graceffo1990!`

## Production Deployment

For production, consider:

1. **Reverse proxy** (nginx/Caddy) with HTTPS termination
2. **Process manager** (PM2 or systemd) for the Node.js server
3. **Database backups** via `pg_dump`
4. **Environment security** — never commit `.env` to version control

### Example nginx config

```nginx
server {
    listen 443 ssl;
    server_name maintenance.yourcompany.com;

    ssl_certificate /etc/letsencrypt/live/maintenance.yourcompany.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/maintenance.yourcompany.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Example systemd service

```ini
[Unit]
Description=HMM Maintenance Ops
After=postgresql.service

[Service]
WorkingDirectory=/opt/hmm-maintenance-ops
EnvironmentFile=/opt/hmm-maintenance-ops/.env
ExecStart=/usr/bin/npx tsx server.ts
Restart=always
User=hmm

[Install]
WantedBy=multi-user.target
```

## Architecture

The self-hosted version replaces Netlify-specific services with standard equivalents:

| Netlify | Self-Hosted |
|---|---|
| Netlify Functions | Express.js routes |
| Netlify Database | Direct PostgreSQL via `pg` + Drizzle ORM |
| CDN static hosting | Express static file serving |
| Managed deployment | Docker Compose or manual Node.js |

All API endpoints, the AI chat system, and the frontend remain identical in functionality.
