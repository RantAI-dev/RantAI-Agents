# NQRust MicroVM Installer Agent — Design Spec

- **Date:** 2026-06-05
- **Status:** Approved (brainstorming complete) → implementation
- **Author:** kleopasevan + Claude

## 1. Problem

Build an AI agent, with **RantaiClaw at its core**, that installs and configures
**nqrust-microvm** (and other NQRust products) on remote Linux hosts via natural-language
prompting. Example trigger:

> "install nqrust-microvm on the host reachable over ssh: user/pass or key, 192.0.2.10,
> then interactively ask me the config I want."

The agent SSHes to the target, gathers the desired configuration conversationally, provisions
the installer artifact (GitHub Release preferred, local copy as fallback), drives the
installer, and verifies the host is working. Prod-ready, no MVP.

## 2. Key findings (from codebase + machine investigation)

- **nqrust-microvm is a real, shipping product**: `github.com/NexusQuantum/NQRust-MicroVM`
  (v0.4.2), a Cargo workspace at `/home/shiro/nexus/nqrust-microvm/NQRust-MicroVM`. It builds
  `manager` (control API :18080), `agent` (per-host Firecracker executor :9090),
  `guest-agent` (in-VM metrics :9000), `nqr-installer` (Ratatui TUI installer), and a Next.js
  UI (:3000). Backed by PostgreSQL. A self-hosted Firecracker microVM cloud platform.
- **`nqr-installer` has a full TUI wizard** (`apps/installer`): Welcome → InstallTypeSelect →
  ModeSelect → NetworkConfig → Config (9 fields) → Preflight → Progress → Verify → Complete.
  It *also* exposes a `--non-interactive` flag interface and a `--config <yaml>` answer file,
  plus `uninstall` and `disk-install` subcommands.
- **The installer already owns the install logic** — KVM checks, apt packages, the `nqrust`
  system user, dirs (`/opt/nqrust-microvm`, `/srv/fc`, `/srv/images`, `/etc/nqrust-microvm`),
  Firecracker v1.13.1 download, PostgreSQL setup + migrations, base-image downloads, network
  bridge (NAT/Bridged/Isolated), systemd units, sudoers. **The agent must not reimplement any
  of this.**
- **RantaiClaw** (submodule `packages/rantaiclaw`, upstream `RantAI-dev/RantAIClaw`) is a
  trait-driven Rust agent runtime with 40+ tools (`shell`, `file_read/write`, `http_request`,
  …), skills (`SKILL.md`), gateway, REPL, and an approval/autonomy loop — **but no SSH tool
  and no interactive-TUI driver.** Those two gaps are the entire net-new surface.
- **Artifacts already on this machine** (the operator/control node): `firecracker`
  (`/usr/local/bin`), kernel + rootfs images in `/srv/images/`
  (`vmlinux-5.10.fc.bin`, `alpine-3.18-minimal.ext4`, `ubuntu-24.04-minimal.ext4`, …),
  and the buildable `nqr-installer`. These are the local-fallback source.

## 3. Decisions (locked during brainstorming)

1. **Hybrid architecture**: a native **`ssh` tool in RantaiClaw core** (secure transport) +
   an **`nqrust-microvm` skill** (the brains). Not pure-skill (sshpass leaks secrets, brittle),
   not pure-native (duplicates the shipping installer).
2. **Uniform tmux drive**: drive *every* installer — including nqrust-microvm — through its
   **interactive TUI via tmux**, for one consistent path across all NQRust products. This adds
   a native **`pty` tool (tmux-backed)** in core. The `--non-interactive` flag path is kept only
   as an optional last-resort recovery, not the normal flow.
3. **`pty`/tmux driver lives in core**, alongside `ssh`.
4. **Artifact source**: prefer the GitHub Release on the target; fall back to scp'ing the local
   prebuilt `nqr-installer` (+ `/srv/images/*`) from the operator machine when the target can't
   reach GitHub.
5. **Surfaces**: CLI / REPL for v1, but **architected so one RantaiClaw can later install across
   many hosts** (session registry keyed by `user@host:port`).
6. **SSH library**: `russh` + `russh-sftp` — pure-Rust, tokio-native, no libssh2 C dependency.

## 4. Why tmux (the core trick)

The installer runs **inside a detached tmux session on the target**, so it gets a real TTY and
behaves fully interactively. We drive it with ordinary `ssh exec` of `tmux send-keys` /
`tmux capture-pane` commands. Consequences:

- **No terminal emulator to build** and no raw-PTY escape parsing — tmux renders the screen for us.
- **Session survives an SSH drop** — a long install is not killed by a network blip.
- **Operator can `tmux attach`** to watch or take over.
- **sudo/password prompts are handled naturally** — the agent detects `[sudo] password:` on the
  rendered screen and types it.

## 5. Goals / Non-goals

**Goals (v1)**
- Conversational install of nqrust-microvm on a single remote Ubuntu/Debian x86_64 host.
- Secure SSH with password, private key (path or pasted + passphrase), or ssh-agent.
- Uniform tmux-driven TUI piloting; ask the operator on-demand for any unmodeled field.
- Artifact provisioning: GitHub Release preferred, local scp fallback.
- Preflight, structured verification, optional microVM smoke-test.
- Idempotency (detect prior install) + rollback (product's own uninstall).
- Secret hygiene; autonomy/approval gating; plan-preview before first keystroke.
- Multi-host-ready by construction (no rewrite needed to add a fleet loop).

**Non-goals (v1, noted extension points)**
- Gateway/webhook + rantaiclaw-ui surfaces.
- Parallel fleet rollout with per-host dashboards.
- Non-Debian distros (needs upstream installer support).
- Reimplementing any install/orchestration logic the product already owns.

## 6. Architecture

```
  Operator (laptop / control VM)                       Target host(s) over SSH
 ┌──────────────────────────────────┐                ┌───────────────────────────────┐
 │ rantaiclaw (patched)             │                │  Ubuntu/Debian x86_64 + KVM   │
 │  ├─ CORE: ssh tool (russh) ──────┼─ ssh / sftp ──▶│  preflight.sh                 │
 │  ├─ CORE: pty tool (tmux) ───────┼─ tmux ctrl ───▶│  tmux ⟶ sudo nqr-installer    │
 │  │     start/screen/send/wait    │   send-keys     │     (release ⇣ or scp local)  │
 │  ├─ SKILL: nqrust-microvm        │   capture-pane  │  → manager+agent+ui+postgres  │
 │  │     screen-map + config + .sh │                │  verify.sh / smoke-test.sh    │
 │  └─ agent loop (REPL/CLI)        │◀─ screens ──────┤  systemd + /v1/health         │
 │     conversational Q&A + approval│                │                               │
 └──────────────────────────────────┘                └───────────────────────────────┘
   local fallback: ./nqr-installer + /srv/images/*         (multi-host = loop over targets)
```

### 6.1 Component A — `ssh` tool (RantaiClaw core)

- **Library:** `russh` + `russh-sftp` (pure-Rust, tokio-native).
- **Auth:** password · private key (file path or pasted PEM + optional passphrase) · ssh-agent.
- **Actions (one tool, action-dispatched):**
  - `connect` — open + cache a session; host-key policy; returns a session handle/id.
  - `exec` — run a command; return `{rc, stdout, stderr}`.
  - `exec_stream` — run a long command; stream stdout back as deltas.
  - `push` / `pull` — SFTP upload/download (file or dir).
  - `disconnect` — close a session.
- **Session registry** keyed by `user@host:port` → concurrent multi-host sessions; this is what
  makes fleet a later loop, not a rewrite.
- **Secret hygiene:** credentials handed in-process to russh; key material only ever in a `0600`
  temp wiped after use; passwords/passphrases/db secrets scrubbed from all tool output, logs,
  and transcript before the LLM sees them. Integrates with the existing autonomy/approval gate.
- **Host keys:** TOFU into a `known_hosts` by default; strict mode configurable.

### 6.2 Component C — `pty` tool (RantaiClaw core, tmux-backed)

Backend: `local` shell, or **through an open `ssh` session** (remote target). Ensures `tmux`
present (preflight `apt-get install -y tmux`).

- `start(command, {session, cols=200, rows=50})` → `tmux new-session -d -s S -x cols -y rows 'command'`.
- `screen({session})` → `tmux capture-pane -t S -p` (ANSI-stripped rendered text).
- `send({session, keys})` → `tmux send-keys -t S …` with named keys
  (`Up/Down/Left/Right/Enter/Tab/BTab/Escape/Space/Backspace/C-c`) and literal text (`-l`).
- `wait({session, until: regex|"stable", timeout})` → act only on **settled frames**
  (screen unchanged for N ms) — prevents acting on half-drawn TUIs.
- `stop({session})` → `tmux kill-session -t S`.

The native tool owns the fiddly bits: named-key translation, stable-frame detection, timeouts,
ANSI stripping. Pinned geometry (200×50) for predictable rendering.

### 6.3 Component B — `nqrust-microvm` skill (the brains)

A `SKILL.md` (no Rust compile; iterable; ClawHub-distributable) plus bundled assets:

- **Screen-map playbook** for the `nqr-installer` TUI: for each screen (identified by header
  text anchors), what it means, what keys to send, which config field maps to it. Covers the
  full flow Welcome → ModeSelect → NetworkConfig → Config → Preflight → Progress → Verify →
  Complete, plus `[sudo] password` handling and the bridged-mode reboot confirm.
- **Config schema**: the conversational question set (mode, network, database, UI, container
  runtime, Docker, single-vs-cluster) with defaults + one-line tradeoff explanations, and the
  set of defaulted-but-editable values (paths, bridge name, db name/user, log level).
- **Bundled scripts** pushed via `ssh.push` and run via `ssh.exec`:
  - `preflight.sh` — OS=Ubuntu/Debian, arch=x86_64, `/dev/kvm`, virt flags, RAM/disk,
    prior-install detection, GitHub reachability, ensure `tmux`.
  - `verify.sh` — `systemctl is-active nqrust-manager nqrust-agent`, `curl /v1/health`,
    agent heartbeat registered.
  - `smoke-test.sh` — create → boot → destroy a tiny microVM via the manager API (the real proof).
- **Artifact resolver** (playbook logic): reachable target → download pinned release
  (checksum-verified); else scp local `nqr-installer` (+ images) from the operator node.
- **Generic interactive-pilot guidance**: for other interactive-only NQRust products — read the
  screen, infer the wizard, ask the operator when unsure. nqrust-microvm is the fully-modeled case.

## 7. End-to-end run sequence

1. **Prompt** → host + ssh auth (+ any stated preferences).
2. **Connect** → `ssh.connect`; TOFU host key; auth; cache session; check sudo capability.
3. **Preflight** → push + run `preflight.sh`; ensure `tmux`; detect prior install + GitHub reachability.
4. **Artifact** → release-on-target if reachable, else scp local prebuilt.
5. **Gather** → confirm/ask high-impact choices; show summary table; **approval gate** ("proceed?").
6. **Pilot TUI** → `pty.start("sudo nqr-installer")` in tmux 200×50; loop
   `wait(stable) → screen() → identify → send(keys)`; handle sudo/password prompts; narrate
   progress; ask operator on-demand for unmodeled fields.
7. **Verify** → after Complete, run `verify.sh` (+ optional `smoke-test.sh`) via `ssh.exec`.
8. **Report** → endpoints (manager :18080, UI :3000), default creds (warn to change), run record saved.

## 8. Idempotency · rollback · security

- **Idempotent:** preflight detects prior install → offer *skip / repair / upgrade /
  uninstall+reinstall*, never a blind re-run.
- **Rollback:** on TUI error or failed verify → offer `nqr-installer uninstall --non-interactive
  --force` (optionally keep data); pull tmux scrollback + `/var/log/nqrust-microvm` for diagnosis.
- **Security:** every privileged/remote step gated by autonomy/approval; plan-preview before the
  first keystroke; explicit confirm before a bridged-mode reboot; secrets collected securely,
  never echoed/logged/persisted, scrubbed from transcript; host-key verification.
- **tmux robustness:** session persists across SSH drops; operator can `tmux attach`;
  "unknown screen ⇒ capture + ask/abort"; per-action timeouts; pinned geometry.

## 9. Verification & test strategy

- **Unit (Rust):** `ssh` tool (auth modes, exec, sftp, secret-scrubbing) vs a local sshd;
  `pty` tool (key translation, stable-frame detection, ANSI strip) vs a scripted local TUI.
- **Integration (gold standard):** spin a throwaway VM (multipass / cloud-init), run the whole
  flow against it — connect → drive the real `nqr-installer` TUI via tmux → verify → boot a microVM.
- **Idempotency/rollback tests** + a **golden screen-map snapshot** of the nqr-installer TUI
  (catches playbook drift when the product updates).
- **Lint gates:** run rantaiclaw `rust_quality_gate.sh` + `rust_strict_delta_gate.sh` before
  pushing submodule changes.

## 10. Assumptions

- Target hosts are Ubuntu/Debian x86_64 with KVM (what `nqr-installer` supports). Preflight
  detects and refuses politely otherwise.
- The operator runs RantaiClaw on a machine that holds the local-fallback artifacts
  (`nqr-installer` build + `/srv/images/*`).
- Network reachability operator→target over SSH; target→GitHub optional (drives release-vs-local).

## 11. Roadmap (post-v1 extension points)

- Fleet loop + parallel rollout (the session registry already supports it).
- Gateway/webhook + rantaiclaw-ui chat-console surfaces with live progress.
- Per-product skills for the other interactive-only NQRust products.
- Non-Debian distro support (needs upstream installer work).
