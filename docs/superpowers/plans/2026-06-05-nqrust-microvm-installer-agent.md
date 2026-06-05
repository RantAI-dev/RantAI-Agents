# NQRust MicroVM Installer Agent — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline) — executed in this session with TDD + lint gates. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add two core tools to RantaiClaw — `ssh` (russh transport) and `pty` (tmux screen-driver) — plus an `nqrust-microvm` skill that pilots the `nqr-installer` TUI over tmux to install NQRust-MicroVM on a remote host.

**Architecture:** Shared module `src/remote/` owns the russh session registry + exec/sftp. `ssh` tool exposes connect/exec/push/pull/disconnect. `pty` tool builds `tmux` control commands and runs them via `src/remote::exec_on` (remote) or `tokio::process::Command` (local), with key-translation, ANSI-strip and stable-frame detection. The skill is prompt + bundled scripts; it calls the two core tools. All Rust gated behind a `remote-install` cargo feature (added to `default`).

**Tech stack:** Rust (tokio 1.42, async-trait, anyhow, serde_json), `russh` + `russh-sftp` (pure-Rust SSH/SFTP, rustls-compatible), system `tmux` on targets. Skill = SKILL.md + bash scripts.

**Spec:** `docs/superpowers/specs/2026-06-05-nqrust-microvm-installer-agent-design.md`
**Internals reference (verbatim citations):** `docs/superpowers/specs/2026-06-05-nqrust-microvm-installer-research-notes.md`

---

## Critical context (from code investigation)

- **Submodule `packages/rantaiclaw` is DIRTY on branch `feat/kb-integrate`** (uncommitted KB work). → Do all Rust work in an **isolated git worktree** branched off the current submodule HEAD so the KB WIP is untouched and the strict-delta gate sees only our changes (`BASE_SHA=<branch-point>`).
- **Tool trait** (`src/tools/traits.rs`): `async fn execute(&self, args: serde_json::Value) -> anyhow::Result<ToolResult>`; `ToolResult { success, output, error }`. Policy failures return `Ok(ToolResult{success:false,error:Some(..)})`, not `Err`.
- **Security contract**: first `self.security.can_act()` then `self.security.record_action()`. But `ssh` MUST allow private/loopback hosts (targets are LAN IPs) — do NOT copy http_request's private-IP block.
- **Registration** (`src/tools/mod.rs`): add `pub mod`/`pub use`; in `all_tools_with_runtime` **push** `Arc::new(SshTool::new(security.clone()))` / `PtyTool::new(security.clone())` — do not change the builder signature.
- **Approval** is config-name-driven (`src/approval/mod.rs`); add `"ssh"`,`"pty"` to `default_always_ask()` (`src/config/schema.rs:~1990`). Supervised default already prompts; non-CLI channels auto-deny unless `auto_approve` / autonomy=full.
- **Cargo**: no `[workspace.dependencies]`; per-crate deps. `panic="abort"`, `opt-level="z"`, `clippy::pedantic` crate-wide. Binary = `rantaiclaw`. Lint: `bash scripts/ci/rust_quality_gate.sh --strict` + `bash scripts/ci/rust_strict_delta_gate.sh` (honors `BASE_SHA`) + `cargo test`.
- **Skill loader** (`src/skills/mod.rs`): scans `<workspace_dir>/skills/<name>/SKILL.md`; **`requires.bins` is a hard gate** (omit tmux/ssh — they're remote needs); SKILL.md body is injected as the playbook; `.md` skills can't declare executable tools (we use core `ssh`/`pty`).
- **Installer**: release asset `nqr-installer-x86_64-linux-musl` at `https://github.com/NexusQuantum/NQRust-MicroVM/releases/latest/download/nqr-installer-x86_64-linux-musl`; run `sudo nqr-installer install` (TUI). Screen map + drive-keys captured in the research notes (§2.1–2.3).

---

## File structure

**rantaiclaw submodule (in worktree):**
- Create `src/remote/mod.rs` — module root: re-exports, `SessionKey`, errors.
- Create `src/remote/registry.rs` — global session registry (`OnceLock<Mutex<HashMap<String, Arc<SshSession>>>>`) + tmux-target map.
- Create `src/remote/session.rs` — russh client handler, `connect()`, `exec_on()`, sftp `push()`/`pull()`, `disconnect()`.
- Create `src/remote/keys.rs` — `send-keys` token translation + ANSI strip + stable-frame helpers (pure, unit-tested).
- Create `src/tools/ssh.rs` — `SshTool` (action-dispatched Tool).
- Create `src/tools/pty.rs` — `PtyTool` (tmux command builder + drive loop helpers).
- Modify `Cargo.toml` — add `russh`, `russh-sftp` as optional deps; `remote-install` feature; add to `default`.
- Modify `src/main.rs` or `src/lib.rs` — `#[cfg(feature="remote-install")] pub mod remote;` (place where modules are declared).
- Modify `src/tools/mod.rs` — `pub mod`/`pub use` + registration pushes (feature-gated).
- Modify `src/config/schema.rs` — `default_always_ask()` includes `ssh`,`pty`.

**RantAI-Agents repo (parent, on `feature/nqrust-microvm-installer-agent`):**
- Create `assets/rantaiclaw-skills/nqrust-microvm/SKILL.md` — playbook.
- Create `assets/rantaiclaw-skills/nqrust-microvm/scripts/preflight.sh`
- Create `assets/rantaiclaw-skills/nqrust-microvm/scripts/verify.sh`
- Create `assets/rantaiclaw-skills/nqrust-microvm/scripts/smoke-test.sh`
- Create `assets/rantaiclaw-skills/nqrust-microvm/scripts/resolve-artifact.sh` — release-or-local fetch on target.
- Create `scripts/deploy-nqrust-skill.sh` — copy skill into `~/.rantaiclaw/.../workspace/skills/`.

---

## Tasks

### Task 1 — Isolated worktree + deps + feature gate (compiles)
**Files:** worktree of `packages/rantaiclaw`; `Cargo.toml`; module decl.
- [ ] 1.1 Verify submodule state; create worktree branched off current HEAD:
  `git -C packages/rantaiclaw worktree add ../.rc-worktrees/ssh-pty -b feature/ssh-pty-tools HEAD`
  Record `BASE_SHA=$(git -C packages/rantaiclaw rev-parse HEAD)` for the delta gate.
- [ ] 1.2 Add to `[dependencies]` (worktree `Cargo.toml`): `russh = { version = "0.45", optional = true }`, `russh-sftp = { version = "2.0", optional = true }` (pin exact versions that resolve; adjust API to the resolved version). Add `[features] remote-install = ["dep:russh", "dep:russh-sftp"]`; append `remote-install` to `default`.
- [ ] 1.3 Declare module: add `#[cfg(feature = "remote-install")] pub mod remote;` alongside existing module declarations.
- [ ] 1.4 Stub `src/remote/mod.rs` with empty submodules so it compiles. Run `cargo build --features remote-install` → builds.
- [ ] 1.5 Commit: `feat(remote): add russh deps + remote-install feature scaffold`.

### Task 2 — Pure helpers (TDD): key translation, ANSI strip, stable-frame
**Files:** `src/remote/keys.rs`; tests inline.
- [ ] 2.1 Write failing tests: `translate_keys(["Down","Enter"])` → tmux args `["Down","Enter"]`; `translate_keys([{text:"hello"}])` → `["-l","hello"]`; mixed; reject empty. `strip_ansi("\x1b[31mX\x1b[0m")=="X"`. `frames_stable(a,a)==true`, `frames_stable(a,b)==false`.
- [ ] 2.2 Run tests → fail. 2.3 Implement minimal. 2.4 Run → pass. 2.5 Commit `feat(remote): key/ansi/frame helpers`.
(Key tokens accepted: `Up Down Left Right Enter Tab BTab Escape Space BSpace C-c`; objects `{ "text": "…" }` → literal `-l` send. Validate against an allowlist; unknown named key → error.)

### Task 3 — russh session registry + connect/exec/sftp (`src/remote/session.rs`, `registry.rs`)
**Files:** `src/remote/session.rs`, `src/remote/registry.rs`.
- [ ] 3.1 Implement `russh::client::Handler` (accept server key via TOFU into `~/.rantaiclaw/known_hosts`; configurable strict). `pub async fn connect(host,port,user,Auth) -> Result<String session_id>`; auth variants: `Password(String)`, `Key{path|pem, passphrase}`, `Agent`.
- [ ] 3.2 `pub async fn exec_on(session_id, command, timeout) -> Result<ExecOut{rc,stdout,stdout_truncated}>` via `channel_open_session` + `exec`, draining `ChannelMsg::Data`/`ExitStatus`.
- [ ] 3.3 `pub async fn push(session_id, local, remote)` / `pull(...)` via `russh-sftp` subsystem.
- [ ] 3.4 `pub async fn disconnect(session_id)`; registry insert/get/remove keyed `user@host:port`.
- [ ] 3.5 Secret scrubbing: never log password/passphrase; `ExecOut` redaction helper for known-secret substrings.
- [ ] 3.6 Tests (gated, require local sshd → mark `#[ignore]` if absent): connect to `127.0.0.1` with key, `exec("echo hi")` rc=0 stdout "hi". Pure tests for session-key formatting + redaction run always.
- [ ] 3.7 `cargo build --features remote-install`; commit `feat(remote): russh registry + exec/sftp`.

### Task 4 — `ssh` tool (`src/tools/ssh.rs`)
**Files:** `src/tools/ssh.rs`; register in `src/tools/mod.rs`.
- [ ] 4.1 `SshTool{ security: Arc<SecurityPolicy> }`; `name()="ssh"`; schema with `action` enum (connect/exec/push/pull/disconnect) + per-action fields (host,port,user,auth{method,password,key_path,key_pem,passphrase},session,command,local_path,remote_path).
- [ ] 4.2 `execute`: security gates first; dispatch to `src/remote`; return JSON output (rc/stdout/stderr or session id); policy/validation failures → `Ok(success:false)`. Allow private/loopback hosts.
- [ ] 4.3 Tests: schema shape; missing-`action` → error; readonly autonomy blocks (mirror http_request test).
- [ ] 4.4 Register (`pub mod ssh; pub use ssh::SshTool;` + push, all `#[cfg(feature="remote-install")]`). Build. Commit `feat(tools): ssh tool`.

### Task 5 — `pty` tool (`src/tools/pty.rs`)
**Files:** `src/tools/pty.rs`; register.
- [ ] 5.1 `PtyTool{ security }`; `name()="pty"`; actions start/screen/send/wait/stop; params session(default "nqr"), target("local"|ssh session id), command, cols(200), rows(50), keys[], until(regex), stable(bool), timeout_ms.
- [ ] 5.2 tmux command builders (pure, tested): `new-session -d -s S -x C -y R 'cmd'`, `capture-pane -t S -p`, `send-keys -t S <translated>`, `kill-session -t S`.
- [ ] 5.3 Runner: `run_tmux(target, args)` → local `tokio::process::Command("tmux")` or `remote::exec_on(session,"tmux …")`. Store tmux-session→target in registry on `start`.
- [ ] 5.4 `wait`: poll `screen()` every 400ms until `until` regex matches OR (stable && two consecutive identical frames) OR timeout; return final screen.
- [ ] 5.5 Tests: command-builder strings exact; key translation integrated; wait stable-frame logic with a fake screen source.
- [ ] 5.6 Register + build. Commit `feat(tools): pty tmux driver`.

### Task 6 — Approval defaults + lint + full build
**Files:** `src/config/schema.rs`.
- [ ] 6.1 Add `"ssh"`,`"pty"` to `default_always_ask()`. Build.
- [ ] 6.2 `cargo test --features remote-install` (ignored sshd tests skipped) → green.
- [ ] 6.3 `cargo fmt --all`; `bash scripts/ci/rust_quality_gate.sh --strict`; `BASE_SHA=<branch-point> bash scripts/ci/rust_strict_delta_gate.sh` → clean.
- [ ] 6.4 `cargo build --release --features remote-install` → `target/release/rantaiclaw`. Commit `feat(config): always-ask ssh/pty; lint clean`.

### Task 7 — `nqrust-microvm` skill + scripts (parent repo)
**Files:** `assets/rantaiclaw-skills/nqrust-microvm/{SKILL.md,scripts/*.sh}`, `scripts/deploy-nqrust-skill.sh`.
- [ ] 7.1 `preflight.sh`: assert `uname -m`=x86_64, OS=debian/ubuntu (`/etc/os-release`), `/dev/kvm` present + readable, `egrep -c '(vmx|svm)' /proc/cpuinfo`>0, RAM≥4G, disk≥20G, ensure `tmux` (`apt-get install -y tmux` if missing), detect prior install (`systemctl status nqrust-manager`, `/opt/nqrust-microvm`), test GitHub reachability. Emit a machine-readable summary (`KEY=VALUE` lines) + exit non-zero on hard-fail.
- [ ] 7.2 `resolve-artifact.sh <dest>`: if GitHub reachable → `curl -fsSL <release-url> -o <dest>/nqr-installer && chmod +x`; else exit 10 (signal: agent should scp local). Verify size>0.
- [ ] 7.3 `verify.sh`: `systemctl is-active nqrust-manager nqrust-agent`; `curl -fsS http://localhost:18080/v1/health`; report PASS/FAIL lines.
- [ ] 7.4 `smoke-test.sh`: create a tiny VM via manager API, poll running, then destroy; PASS/FAIL. (Documented best-effort; guarded behind a flag.)
- [ ] 7.5 `SKILL.md`: frontmatter (`name`,`description`,`version`,`tags`; **no `requires.bins`**); body = the playbook: connect→preflight→artifact→gather config→`pty.start("sudo nqr-installer install")`→screen-map drive table→sudo handling→verify→report→rollback (`nqr-installer uninstall --non-interactive --force`). Embed the screen→keys table from research §2.1–2.3.
- [ ] 7.6 `deploy-nqrust-skill.sh`: copy skill dir to the active profile's `workspace/skills/nqrust-microvm/`.
- [ ] 7.7 Commit (parent repo) `feat(skill): nqrust-microvm installer playbook + scripts`.

### Task 8 — Deploy + verify + handoff
- [ ] 8.1 Install built binary to `~/.local/bin/rantaiclaw` (back up the old one); `rantaiclaw --version`.
- [ ] 8.2 Run `deploy-nqrust-skill.sh`; confirm `rantaiclaw skills list` shows `nqrust-microvm`.
- [ ] 8.3 Localhost mechanics test (no remote host needed): `rantaiclaw` drives `pty.start` on a local throwaway TUI (e.g. drive the real `nqr-installer` Welcome screen in tmux locally, capture, send Enter) to prove tmux drive works end-to-end. Document output.
- [ ] 8.4 Write a `RUNBOOK` section: the exact operator prompt + the full remote integration test against a real target host (requires user-provided host).
- [ ] 8.5 Update MEMORY.md project note. Final commit + branch summary.

---

## Verification strategy
- **Unit:** pure helpers (keys/ansi/frame/tmux-builders/redaction/session-keys) always run; russh sshd tests `#[ignore]` unless a local sshd is reachable.
- **Build/lint:** `cargo build --release --features remote-install`, quality gate `--strict`, strict-delta with `BASE_SHA`.
- **Mechanics (local):** drive a real tmux TUI locally via the `pty` tool (Task 8.3).
- **Full remote (runbook):** operator runs against a real Ubuntu/Debian KVM host; I cannot provision one, so this is documented + scripted, not self-verified.

## Self-review notes
- Every spec section maps to a task: ssh tool→T3/T4; pty/tmux→T2/T5; skill+scripts+artifact resolver→T7; preflight/verify/smoke→T7; idempotency/rollback→T7 playbook; security/approval→T4/T5/T6; tests→all + T8; multi-host-ready→registry keyed by user@host:port (T3).
- `exec_stream` from the spec is **deferred**: tmux polling (`pty.wait/screen`) covers long-running interactivity, so streaming-to-UI is unnecessary for v1; `ssh.exec` keeps a generous timeout for short commands.
- Naming consistency: `remote::exec_on`, `remote::connect`, `remote::push/pull`, `SshTool`, `PtyTool`, feature `remote-install` used identically across tasks.
