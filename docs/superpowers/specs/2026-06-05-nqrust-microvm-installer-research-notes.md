# Research: `nqrust-microvm` RantaiClaw skill — verbatim source citations

Read-only research output. Two areas: (1) RantaiClaw skills system, (2) nqr-installer TUI screen map.

All `file_path:line` citations are absolute. Code is quoted verbatim.

---

# AREA 1 — RantaiClaw skills system

Base: `/home/shiro/rantai/RantAI-Agents/packages/rantaiclaw`

## 1.1 — Skill data structures (`src/skills/mod.rs`)

### `Skill` struct — `src/skills/mod.rs:21-50`

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub version: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub tools: Vec<SkillTool>,
    #[serde(default)]
    pub prompts: Vec<String>,
    #[serde(skip)]
    pub location: Option<PathBuf>,
    /// Declared dependencies extracted from `metadata.clawdbot.requires` and
    /// the top-level `env:` block in SKILL.md frontmatter. Used by the
    /// loader to filter unusable skills (missing bins, env, wrong OS) and
    /// to surface "why" via `skills list` / `skills inspect`.
    #[serde(default)]
    pub requires: SkillRequires,
    /// Install recipes parsed from `metadata.clawdbot.install[]`. Each
    /// recipe is one way to fulfil a missing binary requirement
    /// (`brew install ...`, `npm install -g ...`, etc.). The
    /// `skills install-deps` runner picks one preferred recipe per skill
    /// based on host availability. Empty when the skill doesn't ship
    /// install metadata — user has to install deps themselves.
    #[serde(default)]
    pub install_recipes: Vec<SkillInstallRecipe>,
}
```

### `SkillTool` struct — `src/skills/mod.rs:171-182`

```rust
/// A tool defined by a skill (shell command, HTTP call, etc.)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillTool {
    pub name: String,
    pub description: String,
    /// "shell", "http", "script"
    pub kind: String,
    /// The command/URL/script to execute
    pub command: String,
    #[serde(default)]
    pub args: HashMap<String, String>,
}
```

> NOTE: `SkillTool.command`/`args` are ONLY populated from `SKILL.toml` (`[[tools]]`). For
> SKILL.md, `load_skill_md` always sets `tools: Vec::new()` (see `src/skills/mod.rs:645`). The
> `## Tools` block seen in bundled SKILL.md files (e.g. `web_search`) is just prose inside
> `prompts[0]`; it is NOT parsed into `SkillTool`. So a SKILL.md cannot declare structured
> executable tools — only instructions.

### `SkillRequires` struct — `src/skills/mod.rs:117-135`

```rust
/// OpenClaw / ClawHub-format declared dependencies for a skill. Mirrors the
/// `metadata.clawdbot.requires` shape used by ClawHub-published skills:
///   metadata: {"clawdbot":{"requires":{"bins":["curl","gh"]},"os":["linux","darwin"]}}
/// plus the YAML-block `env:` style used by skills like `freeride`:
///   env:
///     - name: OPENROUTER_API_KEY
///       required: true
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SkillRequires {
    /// Binary executables that must be on `$PATH`.
    #[serde(default)]
    pub bins: Vec<String>,
    /// Required environment variables (must be set and non-empty).
    #[serde(default)]
    pub env: Vec<String>,
    /// Allowed operating systems (`linux`, `darwin`, `windows`). Empty = any.
    #[serde(default)]
    pub os: Vec<String>,
}
```

### `SkillInstallRecipe` struct — `src/skills/mod.rs:65-104`

```rust
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SkillInstallRecipe {
    /// Stable identifier (e.g. "brew", "npm-global"). Used for logging.
    #[serde(default)]
    pub id: String,
    /// Recipe kind: brew | npm | uv | go | download.
    #[serde(default)]
    pub kind: String,
    /// Binaries this recipe provides (validates after install).
    #[serde(default)]
    pub bins: Vec<String>,
    /// Human-readable label (e.g. "Install Gemini CLI (brew)").
    #[serde(default)]
    pub label: String,
    /// Platform filter; empty = any.
    #[serde(default)]
    pub os: Vec<String>,
    /// Homebrew formula (kind=brew). Tap-prefixed allowed: `org/tap/formula`.
    #[serde(default)]
    pub formula: Option<String>,
    /// Package name (kind=npm/uv).
    #[serde(default)]
    pub pkg: Option<String>,
    /// Go module path with optional `@version` suffix (kind=go).
    #[serde(default)]
    pub module: Option<String>,
    /// Direct-download URL (kind=download).
    #[serde(default)]
    pub url: Option<String>,
    /// Archive type (`tar.gz`, `tar.bz2`, `zip`, or empty/`raw` for no extract).
    #[serde(default)]
    pub archive: Option<String>,
    /// Number of leading directory components to strip on extract.
    #[serde(default)]
    pub strip_components: Option<usize>,
    /// Target directory for download recipes; defaults to
    /// `~/.rantaiclaw/tools/<skill-slug>/`.
    #[serde(default)]
    pub target_dir: Option<String>,
}
```

### `SkillManifest` / `SkillMeta` (the SKILL.toml schema) — `src/skills/mod.rs:184-208`

```rust
/// Skill manifest parsed from SKILL.toml
#[derive(Debug, Clone, Serialize, Deserialize)]
struct SkillManifest {
    skill: SkillMeta,
    #[serde(default)]
    tools: Vec<SkillTool>,
    #[serde(default)]
    prompts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SkillMeta {
    name: String,
    description: String,
    #[serde(default = "default_version")]
    version: String,
    #[serde(default)]
    author: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

fn default_version() -> String {
    "0.1.0".to_string()
}
```

## 1.2 — On-disk path + `CLAW_HOME`/workspace resolution

### Doc comment giving the canonical path — `src/skills/mod.rs:18-20`

```rust
/// A skill is a user-defined or community-built capability.
/// Skills live in `~/.rantaiclaw/workspace/skills/<name>/SKILL.md`
/// and can include tool definitions, prompts, and automation scripts.
```

### The directory the loader scans

`load_workspace_skills` scans THREE candidate `skills/` dirs and dedupes by name (earlier
source wins) — `src/skills/mod.rs:298-346`:

```rust
fn load_workspace_skills(workspace_dir: &Path) -> Vec<Skill> {
    // Skills can live in three places:
    //   1. `<active_profile>/skills/`        — clawhub::install_one,
    //                                          bundled::install_starter_pack
    //   2. `<workspace_dir>/../skills/`      — profile-relative when
    //                                          workspace_dir is the canonical
    //                                          `<profile>/workspace/` shape
    //   3. `<workspace_dir>/skills/`         — v0.4.x layout, also used by the
    //                                          local-path `skills install`
    //                                          which symlinks into here
    // ...
    let mut skills = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    if let Ok(profile) = crate::profile::ProfileManager::active() {
        for s in load_skills_from_directory(&profile.skills_dir()) {
            if seen.insert(s.name.clone()) {
                skills.push(s);
            }
        }
    }

    if let Some(profile_root) = workspace_dir.parent() {
        let profile_skills = profile_root.join("skills");
        for s in load_skills_from_directory(&profile_skills) {
            if seen.insert(s.name.clone()) {
                skills.push(s);
            }
        }
    }

    let workspace_skills = workspace_dir.join("skills");
    for s in load_skills_from_directory(&workspace_skills) {
        if seen.insert(s.name.clone()) {
            skills.push(s);
        }
    }

    skills
}
```

Per-directory scan: each subdir must contain `SKILL.toml` (tried first) or `SKILL.md` —
`src/skills/mod.rs:348-381`:

```rust
fn load_skills_from_directory(skills_dir: &Path) -> Vec<Skill> {
    if !skills_dir.exists() {
        return Vec::new();
    }
    let mut skills = Vec::new();
    let Ok(entries) = std::fs::read_dir(skills_dir) else {
        return skills;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        // Try SKILL.toml first, then SKILL.md
        let manifest_path = path.join("SKILL.toml");
        let md_path = path.join("SKILL.md");
        if manifest_path.exists() {
            if let Ok(skill) = load_skill_toml(&manifest_path) {
                skills.push(skill);
            }
        } else if md_path.exists() {
            if let Ok(skill) = load_skill_md(&md_path, &path) {
                skills.push(skill);
            }
        }
    }
    skills
}
```

### How `workspace_dir` resolves — there is NO env var literally named `CLAW_HOME` inside rantaiclaw

The root is `~/.rantaiclaw`, and `workspace_dir` defaults to the active profile's
`workspace/`. Pure path helpers — `src/profile/paths.rs:24-65`:

```rust
/// `~/.rantaiclaw` — the global root for everything RantaiClaw owns on disk.
pub fn rantaiclaw_root() -> PathBuf {
    home_dir().join(".rantaiclaw")
}

/// `~/.rantaiclaw/profiles/<name>` — the per-profile root.
pub fn profile_dir(name: &str) -> PathBuf {
    rantaiclaw_root().join("profiles").join(name)
}
...
pub fn workspace_dir(profile: &str) -> PathBuf {
    profile_dir(profile).join("workspace")
}

pub fn skills_dir(profile: &str) -> PathBuf {
    profile_dir(profile).join("skills")
}
```

So in the default-profile case the canonical skills path is:
`~/.rantaiclaw/profiles/<active_profile>/workspace/skills/<name>/SKILL.md`
and the profile-level `~/.rantaiclaw/profiles/<active_profile>/skills/<name>/SKILL.md` is also scanned.

`home_dir()` reads `$HOME` via the `directories` crate — `src/profile/paths.rs:18-22`:

```rust
pub fn home_dir() -> PathBuf {
    directories::UserDirs::new()
        .map(|u| u.home_dir().to_path_buf())
        .expect("HOME must be set")
}
```

`config.workspace_dir` (the `&Path` passed to `load_skills_*`) is resolved at config-load time.
Default is `<rantaiclaw_dir>/workspace` (`src/config/schema.rs:3087`), but it can be overridden
by `RANTAICLAW_WORKSPACE` env var, by a persisted `active_workspace.toml`, or by the active
profile. Field decl: `src/config/schema.rs:279` (`pub workspace_dir: PathBuf`). Override
plumbing: `resolve_runtime_config_dirs` and friends, `src/config/schema.rs:3319-3369`,
`3455-3582`; `RANTAICLAW_WORKSPACE` honored at `src/config/schema.rs:5681`.

> CLAW_HOME note: The IMPLICATION for the skill author / agent-runner is that the platform sets
> `CLAW_HOME` (per project MEMORY.md the agent-runner sets `CLAW_HOME` and writes to
> `<claw_home>/workspace/skills/<name>/SKILL.md`). Inside the rantaiclaw Rust code there is no
> `std::env::var("CLAW_HOME")` for skills; the binary derives everything from `~/.rantaiclaw` +
> profile + `RANTAICLAW_WORKSPACE`. Practically: write the skill to
> `<claw_home>/workspace/skills/nqrust-microvm/SKILL.md` and it will be picked up via candidate
> (3) `<workspace_dir>/skills/`.

## 1.3 — How a skill's `prompts` are injected into the system prompt

Injection happens in the `SkillsSection` prompt section, which calls `skills_to_prompt_with_mode`
— `src/agent/prompt.rs:278-290`:

```rust
impl PromptSection for SkillsSection {
    fn name(&self) -> &str {
        "skills"
    }

    fn build(&self, ctx: &PromptContext<'_>) -> Result<String> {
        Ok(crate::skills::skills_to_prompt_with_mode(
            ctx.skills,
            ctx.workspace_dir,
            ctx.skills_prompt_mode,
        ))
    }
}
```

The renderer — `src/skills/mod.rs:988-1052`. In `Full` mode each skill's `prompts[]` entries
are emitted verbatim as `<instruction>` elements inside `<available_skills>`:

```rust
pub fn skills_to_prompt_with_mode(
    skills: &[Skill],
    workspace_dir: &Path,
    mode: crate::config::SkillsPromptInjectionMode,
) -> String {
    use std::fmt::Write;

    if skills.is_empty() {
        return String::new();
    }

    let mut prompt = match mode {
        crate::config::SkillsPromptInjectionMode::Full => String::from(
            "## Available Skills\n\n\
             Skill instructions and tool metadata are preloaded below.\n\
             Follow these instructions directly; do not read skill files at runtime unless the user asks.\n\n\
             <available_skills>\n",
        ),
        crate::config::SkillsPromptInjectionMode::Compact => String::from(
            "## Available Skills\n\n\
             Skill summaries are preloaded below to keep context compact.\n\
             Skill instructions are loaded on demand: read the skill file in `location` only when needed.\n\n\
             <available_skills>\n",
        ),
    };

    for skill in skills {
        let _ = writeln!(prompt, "  <skill>");
        write_xml_text_element(&mut prompt, 4, "name", &skill.name);
        write_xml_text_element(&mut prompt, 4, "description", &skill.description);
        let location = render_skill_location(
            skill,
            workspace_dir,
            matches!(mode, crate::config::SkillsPromptInjectionMode::Compact),
        );
        write_xml_text_element(&mut prompt, 4, "location", &location);

        if matches!(mode, crate::config::SkillsPromptInjectionMode::Full) {
            if !skill.prompts.is_empty() {
                let _ = writeln!(prompt, "    <instructions>");
                for instruction in &skill.prompts {
                    write_xml_text_element(&mut prompt, 6, "instruction", instruction);
                }
                let _ = writeln!(prompt, "    </instructions>");
            }

            if !skill.tools.is_empty() {
                let _ = writeln!(prompt, "    <tools>");
                for tool in &skill.tools {
                    let _ = writeln!(prompt, "      <tool>");
                    write_xml_text_element(&mut prompt, 8, "name", &tool.name);
                    write_xml_text_element(&mut prompt, 8, "description", &tool.description);
                    write_xml_text_element(&mut prompt, 8, "kind", &tool.kind);
                    let _ = writeln!(prompt, "      </tool>");
                }
                let _ = writeln!(prompt, "    </tools>");
            }
        }

        let _ = writeln!(prompt, "  </skill>");
    }

    prompt.push_str("</available_skills>");
    prompt
}
```

Key consequence for a SKILL.md: since `load_skill_md` sets `prompts: vec![content]`
(`src/skills/mod.rs:646`), the ENTIRE SKILL.md file body (frontmatter + markdown) is injected
verbatim as one `<instruction>` block in Full mode. In Compact mode (default depends on config
`skills.prompt_injection_mode`) only name/description/relative-location are injected and the
agent is told to read the file on demand.

`write_xml_text_element` XML-escapes `& < > " '` — `src/skills/mod.rs:933-957`. So angle
brackets etc. in your SKILL.md are entity-escaped in the injected prompt.

Loader call sites that feed `ctx.skills` (all use `load_skills_with_config(&workspace_dir, &config)`):
- agent builder: `src/agent/agent.rs:445`
- agentic loop: `src/agent/loop_.rs:1951`, `:2433`
- gateway: `src/gateway/mod.rs:417`, `:956`; `src/gateway/api_v1.rs:702`, `:727`
- channels: `src/channels/mod.rs:2850` (load) + `:1937` (`skills_to_prompt_with_mode`)
- TUI: `src/tui/app.rs:274`

## 1.4 — Example SKILL.md files

There is NO in-repo SKILL.md that uses the `metadata`/`clawdbot`/`requires` frontmatter.
Confirmed by grep: no `SKILL.md` under `src/`, `tests/`, `docs/` contains `clawdbot` or
`requires:`. The examples that exist fall into two formats:

### (a) Bundled "simple markdown" format (no YAML frontmatter at all)

`src/skills/bundled/web_search/SKILL.md` (complete, verbatim):

```markdown
# Web Search

## Description
Multi-source web research with citations. Use this skill when the user asks
about current events, factual queries, recent news, or wants deeper context
than the model's training data provides.

## Tools
- name: web_search
  kind: builtin
- name: fetch_url
  kind: builtin

## Instructions
- Issue multiple search queries when breadth matters; reformulate if the first
  pass returns thin or off-topic results.
- Always cite sources with URLs. Prefer permalinks over homepage links.
- Distinguish between primary sources (organizations, official releases,
  papers) and secondary sources (news articles, blog posts).
- When facts conflict between sources, surface the conflict explicitly to the
  user rather than silently picking one.
- Do not fabricate URLs or quote content you have not actually fetched.
- For time-sensitive questions, include the publication date next to each
  citation.
```

For this format: `name` comes from the directory name (`load_skill_md` arg `dir.file_name()`,
`src/skills/mod.rs:617-621`), `description` is extracted as the first non-`#`, non-blank line
(`extract_description`, `src/skills/mod.rs:924-931`) — i.e. the `## Description` heading line
becomes the description unless a `description:` frontmatter key is present. `version` defaults to
`"0.1.0"`.

### (b) Fixture format WITH minimal YAML frontmatter

`tests/fixtures/openclaw_v0.4/skills/code-reviewer/SKILL.md` (complete, verbatim):

```markdown
---
name: code-reviewer
version: 0.3.1
---

# Code reviewer (v0.4 fixture)

Second skill — fixture proves migration handles N-skill copies, not just one.
```

`tests/fixtures/openclaw_v0.3/skills/example-skill/SKILL.md` (complete, verbatim):

```markdown
---
name: example-skill
version: 0.1.0
---

# Example skill

This is a synthetic OpenClaw v0.3 skill used to verify migration copies
the entire skill directory verbatim.
```

### Recommended frontmatter for `nqrust-microvm` (inferred from the parsers)

The frontmatter keys the parser actually reads are: `name`, `description`, `version`, `tags`,
`author`, and `metadata` (inline JSON). See `load_skill_md` (`src/skills/mod.rs:623-651`) +
`parse_yaml_frontmatter` (`src/skills/mod.rs:865-887`). A SKILL.md that declares required
binaries should look like:

```markdown
---
name: nqrust-microvm
description: Drive the nqr-installer TUI over tmux to install NQRust-MicroVM.
version: 0.1.0
tags: [installer, tui, tmux]
metadata: {"clawdbot":{"requires":{"bins":["tmux","ssh"]},"os":["linux"]}}
---

# NQRust-MicroVM installer driver
... markdown instructions (injected verbatim in Full mode) ...
```

Parser constraints to respect (from `parse_yaml_frontmatter`, `src/skills/mod.rs:865-887`):
- The file MUST start with `---\n` (or `---\r\n`) and the block ends at the first `\n---`.
- It's a line-oriented `key: value` splitter on the FIRST `:`. Values are trimmed and have one
  layer of surrounding `"`/`'` stripped. Keys/values that are empty are dropped.
- The whole `metadata: {...}` JSON must be on ONE line (it is then parsed by `serde_json` in
  `parse_skill_metadata`, `src/skills/mod.rs:682-683`). Because the splitter cuts on the first
  `:`, the inline JSON works since everything after `metadata:` is taken as the value.
- `tags:` may be `[a, b]` or a comma list; parsed by `parse_yaml_list` (`src/skills/mod.rs:889-900`).

## 1.5 — How a skill requires external binaries + the filtering/gating logic

### Frontmatter shapes recognized (the format to author)

`parse_skill_metadata` reads two shapes — `src/skills/mod.rs:674-782` (key excerpt):

```rust
    // Shape 1: metadata: {"clawdbot": {...}}
    if let Some(metadata_raw) = frontmatter.get("metadata") {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(metadata_raw) {
            // Accept either the canonical `clawdbot` key (current ClawHub
            // convention) or `openclaw` (older OpenClaw docs convention).
            for ns in ["clawdbot", "openclaw"] {
                if let Some(scoped) = json.get(ns) {
                    if let Some(requires) = scoped.get("requires") {
                        if let Some(bins) = requires.get("bins").and_then(|v| v.as_array()) {
                            req.bins
                                .extend(bins.iter().filter_map(|v| v.as_str().map(String::from)));
                        }
                        if let Some(env) = requires.get("env").and_then(|v| v.as_array()) {
                            req.env
                                .extend(env.iter().filter_map(|v| v.as_str().map(String::from)));
                        }
                    }
                    if let Some(os) = scoped.get("os").and_then(|v| v.as_array()) {
                        req.os
                            .extend(os.iter().filter_map(|v| v.as_str().map(String::from)));
                    }
                    // install[]: each entry is a recipe object ...
```

So: `metadata: {"clawdbot":{"requires":{"bins":[...],"env":[...]},"os":[...]}}`.
Note `os` is read from `clawdbot.os` (sibling of `requires`), NOT from inside `requires`.
A second supported shape is a top-level `env:` YAML list (parsed by `extract_yaml_env_block`,
`src/skills/mod.rs:795-858`) for required env vars only.

### The unmet-check (`tmux`/`ssh` missing → reasons) — `src/skills/mod.rs:137-169`

```rust
impl SkillRequires {
    /// Check whether this skill's declared deps are satisfied on the
    /// current host. Returns the list of unmet reasons (empty = OK).
    pub fn unmet(&self) -> Vec<String> {
        let mut reasons = Vec::new();

        if !self.os.is_empty() {
            let current = std::env::consts::OS;
            if !self.os.iter().any(|o| o.eq_ignore_ascii_case(current)) {
                reasons.push(format!(
                    "wrong OS: requires {} (this is {})",
                    self.os.join(" or "),
                    current
                ));
            }
        }

        for bin in &self.bins {
            if which::which(bin).is_err() {
                reasons.push(format!("missing binary `{bin}`"));
            }
        }

        for var in &self.env {
            match std::env::var(var) {
                Ok(v) if !v.is_empty() => {}
                _ => reasons.push(format!("env `{var}` not set")),
            }
        }

        reasons
    }
}
```

### The GATE — skill is DROPPED at load when `unmet()` is non-empty — `src/skills/mod.rs:225-251`

```rust
pub fn load_skills_with_config(workspace_dir: &Path, config: &crate::config::Config) -> Vec<Skill> {
    let raw = load_skills_with_open_skills_config(
        workspace_dir,
        Some(config.skills.open_skills_enabled),
        config.skills.open_skills_dir.as_deref(),
    );
    raw.into_iter()
        .filter(|s| {
            if let Some(entry) = config.skills.entries.get(&s.name) {
                if !entry.enabled {
                    tracing::debug!(skill = %s.name, "skipped: disabled in config.toml");
                    return false;
                }
            }
            let unmet = s.requires.unmet();
            if !unmet.is_empty() {
                tracing::debug!(
                    skill = %s.name,
                    reasons = %unmet.join("; "),
                    "skipped: unmet requires"
                );
                return false;
            }
            true
        })
        .collect()
}
```

> CONSEQUENCE: If the `nqrust-microvm` SKILL.md declares `requires.bins: ["tmux","ssh"]` and
> either binary is missing on `$PATH`, the skill is FILTERED OUT entirely and never injected
> into the prompt (it won't appear in `<available_skills>`). It is also hidden if
> `[skills.entries.nqrust-microvm] enabled = false` in `config.toml`. `skills list` still shows
> gated skills with their reasons via `load_skills_with_status` (`src/skills/mod.rs:256-279`),
> but the agent prompt path uses `load_skills_with_config` which drops them.
>
> If you do NOT want the skill auto-disabled on hosts lacking tmux/ssh, OMIT `requires.bins` and
> instead instruct the agent (in the markdown body) to verify tmux/ssh presence itself.

---

# AREA 2 — nqr-installer TUI screen map

Base: `/home/shiro/nexus/nqrust-microvm/NQRust-MicroVM/apps/installer`

## 2.0 — Screen enum + flow (for orientation)

`Screen` variants and the render dispatch — `src/ui/mod.rs:38-52`. The enum has 13 variants
including `DiskProgress` (the original question list omitted it). Flow graph from
`next_screen()` / `prev_screen()` — `src/app.rs:646-677`:

- Main path (Live/ISO-less default): Welcome -> ModeSelect -> NetworkConfig -> Config ->
  Preflight -> Progress -> Verify -> Complete.
- Disk-install path: Welcome/InstallTypeSelect -> DiskSelect -> DiskConfig -> DiskProgress ->
  Complete.
- Error: any phase error jumps to `Screen::Error` (`src/main.rs:426-428`).

Note `Welcome` ALWAYS advances to `ModeSelect` (`src/app.rs:646`); `InstallTypeSelect` is only
reachable in ISO mode and also advances to `ModeSelect` for Live, or to `DiskSelect` for Disk
install (the disk branch is taken in `handle_install_type_select_input`, `src/main.rs:461-470`,
which sets `install_type` and loads disks before `next_screen()`).

## 2.1 + 2.2 — Per-screen anchor text, key hints, what is configured (TABLE)

Static brand constants used by Welcome/Complete — `src/theme.rs`:
`PRODUCT_NAME = "NQR-MicroVM"` (`:185`), `COMPANY_NAME = "Nexus"` (`:188`),
`PRODUCT_DESCRIPTION = "Rust Firecracker MicroVM Platform"` (`:191`),
`VERSION = env!("CARGO_PKG_VERSION")` (`:182`). The ASCII `LOGO` is at `src/theme.rs:165-172`
(big block-letters "NQR-MicroVM").

| Screen | Exact header / anchor text (with source) | On-screen key hints | What the user configures |
|---|---|---|---|
| **Welcome** | Block title: none. Body: big ASCII logo; then `"<PRODUCT_NAME>" + " Installer"` → renders **`NQR-MicroVM Installer`** (`welcome.rs:54-55`); `"Rust Firecracker MicroVM Platform"` (`welcome.rs:57` via PRODUCT_DESCRIPTION); `"by Nexus"` (`welcome.rs:59`); `"Version <ver>"` (`welcome.rs:69-70`); `"Rust Firecracker MicroVM Management Platform"` (`welcome.rs:73`). Status-bar name: `"Welcome"` (`status_bar.rs:17`). | `Press` **Enter** `to continue  •` **q** `to quit` (`welcome.rs:81-87`) | Nothing. Just advance. |
| **InstallTypeSelect** | Block title: **` Select Installation Type `** (`install_type_select.rs:22`). Header: **`NQRust-MicroVM Air-Gapped Installation`** (`install_type_select.rs:44`); `"Choose how you want to install:"` (`:49`). List box title `" Options "`. Item names: **`Live Environment Install`**, **`Full Disk Install`** (`app.rs:47-48`). | **↑/↓** `Navigate` **Enter** `Select` **Esc** `Back` **q** `Quit` (`install_type_select.rs:124-132`) | Selects install type. Enter on "Full Disk Install" loads disks and routes to DiskSelect. |
| **DiskSelect** | Block title: **` Select Target Disk `** (`disk_select.rs:23`). Header: `"⚠ "` + **`WARNING: `** + **`This will ERASE ALL DATA on the selected disk!`** (`disk_select.rs:44-48`); `"Select the disk where you want to install NQRust-MicroVM:"` (`:52`). List box title `" Available Disks "` (empty → `" Disks "` + `"No suitable disks found."` + `"Disks must be at least 8GB."`). Details box `" Disk Details "` + `"Press Enter to configure installation options"`. | **↑/↓** `Navigate` **Enter** `Continue` **Esc** `Back` **q** `Quit` (`disk_select.rs:158-166`) | Picks target disk (destructive). |
| **DiskConfig** | Block title: **` Disk Installation Configuration `** (`disk_config.rs:29`). Header: `"Target Disk: <path> (<size>)"` (`:58`); `"Configure installation options:"` (`:63`). Field labels (`DISK_CONFIG_FIELDS`, `disk_config.rs:14-21`): **Hostname, Root Password, Network Mode, Bridge Name, Install Docker, Container Runtime**. | Editing: **Enter** `Confirm` **Esc** `Cancel`. Else: **↑/↓** `Navigate` **e/Space** `Edit` **Enter** `Start Install` **Esc** `Back` (`disk_config.rs:127-144`) | Hostname, root password, network mode, bridge name, docker/runtime toggles for the disk install. Enter starts install (→ DiskProgress). |
| **ModeSelect** | Block title: **` Select Installation Mode `** (`mode_select.rs:21`). Header: `"Choose the installation mode that best fits your needs:"` (`:42`). List box title `" Modes "`. Item names (`app.rs:94-98`): **Production, Development, Manager Only, Agent Only, Minimal** (each suffixed `" (Manager + Agent + UI)"` etc. via `build_components_string`). Desc box title = selected mode name; `"Components: ..."`. | **↑/↓** `Navigate` **Enter** `Select` **Esc** `Back` **q** `Quit` (`mode_select.rs:120-128`) | Selects install mode (which components install). |
| **NetworkConfig** | Block title: **` Network Configuration `** (`network_config.rs:24`). Header: `"Choose the network mode for your MicroVM bridge:"` (`:48`). Mode-list box title `" Network Mode "`; interface-list box title `" Uplink Interface (* = default) "` (only when Bridged). Mode names (`app.rs:158-160`): **NAT, Bridged, Isolated**. Desc box title `"<Mode> Mode"`; `"Bridge: <name>"`; (Bridged) `"Uplink: <iface> (UP/DOWN)"`. | **↑/↓** `Navigate` **Tab** `Switch Panel` **Enter** `Continue` **Esc** `Back` **q** `Quit` (`network_config.rs:110-120`) | Network mode + (if Bridged) uplink interface. |
| **Config** | Block title: **` Configuration `** (`config.rs:32`). Header: `"Configure installation paths and settings:"` (`:53`). Sub-box `" Current Network "` with `"  Interface: ... IP: ... Gateway: ..."`. Field labels (`CONFIG_FIELDS`, `config.rs:14-24`): **Install Directory, Data Directory, Config Directory, Database Host, Database Port, Database Name, Database User, Install Docker, Container Runtime**. Summary `"Mode: <mode> │ Network: <net>"`. | Editing: **Enter** `Confirm` **Esc** `Cancel`. Else: **↑/↓** `Navigate` **e/Space** `Edit` **Enter** `Continue` **Esc** `Back` (`config.rs:128-145`) | Install/data/config dirs, DB host/port/name/user, docker/runtime toggles. |
| **Preflight** | Block title: **` Pre-flight Checks `** (`preflight.rs:22`). Running header: spinner + `" Running pre-flight checks..."` + `"Completed: X/Y"` (`:67-72`). Done header: `"Pre-flight checks complete"` + `"N passed │ N warnings │ N failed"` (`:77-84`). Status box one of: **`✗ Some checks failed`** / **`⚠ Checks passed with warnings`** / `"Running checks..."` / **`✓ All checks passed`** + `"Ready to proceed with installation."`. | If can-continue: **Enter** `Continue` **Esc** `Back` **r** `Re-run checks` **q** `Quit` (`:148-156`). Else: **Esc** `Back` **r** `Re-run checks` **q** `Quit` (`:159-165`). | Nothing editable; reviews checks. Enter spawns the install thread (→ Progress). |
| **Progress** | Block title: **` Installation Progress `** (`progress.rs:22`). Header: optional spinner + current phase name (e.g. **`KVM Setup`**) (`:54-58`) + a phase description line (`get_phase_description`, `:92-108`, e.g. `"Configuring KVM virtualization..."`). Phase sidebar = phase list (`Phase::name`, `app.rs:317-328`: Pre-flight Checks, Dependencies, KVM Setup, Network, Database, Build/Download, Installation, Base Images, Configuration, Sudo Setup, Services, Verification). Log viewer below. | If all phases complete: **Enter** `Continue to verification` (`:76-78`). Else: **↑/↓** `Scroll logs` **Ctrl+C** `Abort installation` (`:81-85`). | Nothing. Watches install; Enter when done. |
| **DiskProgress** | Block title: **` Installing to Disk `** (`disk_progress.rs:39`). Header: `"Target: <disk>  |  Hostname: <host>"` (`:67-70`). Gauge title = current step (from `DISK_INSTALL_STEPS`, `disk_progress.rs:19-31`: Partitioning disk, Formatting partitions, Copying live system, Mounting filesystems, Generating fstab, Configuring system, Setting up users, Installing bootloader, Installing NQRust, Creating services, Cleaning up). Log box `" Installation Log "`. | Done: `"Installation complete! Press "` **Enter** `" to continue"` (`:151-153`). Else: `"Installing... Please wait"` (`:157-159`). | Nothing. Watches disk install. |
| **Verify** | Block title: **` Installation Verification `** (`verify.rs:23`). Header: `"Verifying installation components..."` (`:60`) + `"N passed │ N warnings │ N failed"`. Checklist item titles depend on mode (e.g. `"Manager Binary"`, `"Agent Service"`, `"Manager Health"`, `"Database"`, `"Network Bridge"`, `"KVM Access"`; see `build_verification_items`, `verify.rs:131-209`). Summary: **`✓ Installation verified successfully!`** or **`✗ Verification found issues`**. | **Enter** `Continue` **r** `Re-verify` **q** `Quit` (`verify.rs:119-125`) | Nothing editable; reviews verification. |
| **Complete** | Block title: **` Installation Complete `** (`complete.rs:21`). Header: **`✓ Installation completed successfully!`** (`:44`) + `"NQR-MicroVM is now installed and running."` (`:48-50`). Box `" Access URLs "` (Web UI `http://<host>:3000`, Manager API `:18080`, API Docs `:3000/docs`, Agent API `:9090`). Box `" Next Steps "` with `sudo systemctl status nqrust-*`, `journalctl -u nqrust-manager -f`, etc. | Bridged (needs reboot): `"⚠ A reboot is recommended..."` + `Press` **r** `to reboot now  •` **q** `to exit  •  Thank you for using NQR-MicroVM by Nexus` (`:128-148`). Else: `Press` **Enter** `or` **q** `to exit  •  Thank you for using NQR-MicroVM by Nexus` (`:150-160`). | Nothing. Exit (or reboot). |
| **Error** | Block title: **` Installation Error `** (`error.rs:18`). Header: **`✗ Installation failed`** (`:38`) + `"An error occurred during installation."` (`:40-42`). Box `" Error Details "` (renders `app.error_message`, fallback `"Unknown error occurred"`). Box `" Recovery Options "`: `"Check the installation logs at /var/log/nqrust-install/"`, `"Run with --debug flag for more detailed output"`, `"Try running the uninstaller and reinstalling"`. | **r** `Retry` **Esc** `Go back` **q** `Quit` (`error.rs:109-115`) | Nothing. Retry/back/quit. |

Status bar (bottom row, always rendered) shows `" NQR-MicroVM │ <screen name> │ Step N/8 │ v<ver> "`
— screen-name map at `src/ui/widgets/status_bar.rs:16-30`, step numbers at `:32-46`.

Enum string method sources (verbatim, for anchor matching):
- `InstallType::name` — `src/app.rs:45-50`: `"Live Environment Install"`, `"Full Disk Install"`.
- `InstallMode::name` — `src/app.rs:92-99`: `"Production"`, `"Development"`, `"Manager Only"`,
  `"Agent Only"`, `"Minimal"`.
- `NetworkMode::name` — `src/app.rs:156-161`: `"NAT"`, `"Bridged"`, `"Isolated"`.
- `Phase::name` — `src/app.rs:315-329`: `"Pre-flight Checks"`, `"Dependencies"`, `"KVM Setup"`,
  `"Network"`, `"Database"`, `"Build/Download"`, `"Installation"`, `"Base Images"`,
  `"Configuration"`, `"Sudo Setup"`, `"Services"`, `"Verification"`.

## 2.3 — EXACT keys to drive each screen forward

Central dispatch is `run_app` → per-screen handler — `src/main.rs:370-386`. Global: `Ctrl+C`
always quits (`src/main.rs:361-365`). `q` quits on most screens. Per-screen forward keys
(verbatim handlers cited):

| Screen | Forward key(s) | Selection mechanic | Typing required? |
|---|---|---|---|
| Welcome | **Enter** (`handle_welcome_input`, `main.rs:442-446`) | none | No |
| InstallTypeSelect | **Up/Down** (or **k/j**) to move, then **Enter** (`main.rs:450-474`) | list index `install_type_selection` | No |
| DiskSelect | **Up/Down**(**k/j**), **Enter** (no-op if no disks) (`main.rs:477-501`) | `disk_selection` | No |
| DiskConfig | Navigate **Up/Down**(**k/j**); **e** or **Space** to edit a field; type; **Enter** applies + exits edit; when NOT editing, **Enter** = Start Install (→ DiskProgress) (`main.rs:504-560` incl. apply at `disk_config.rs:228-253`) | field index + text buffer | YES for Hostname/Root Password/Bridge Name (free text); Network Mode/Docker/Runtime accept typed `bridged`/`yes`/`no`/`y`/`1`/`true` etc. |
| ModeSelect | **Up/Down**(**k/j**), **Enter** (`main.rs:574-598` — note Enter handler is in this block) | `mode_selection` | No |
| NetworkConfig | **Up/Down**(**k/j**) navigate; **Tab/BackTab** switch panel (mode↔interface, Bridged only); **Enter** continue (`main.rs:693-761`) | `network_mode_selection` + `interface_selection` | No (pure selection) |
| Config | Navigate **Up/Down**(**k/j**); **e**/**Space** edit; type; **Enter** apply+exit edit; when NOT editing **Enter** = Continue (→ Preflight) (`main.rs:767-812`) | field index + text buffer | YES for dirs/DB host/port/name/user (free text); Docker/Runtime accept typed yes/no |
| Preflight | **Enter** (only if `can_continue` = no Error/InProgress) spawns install thread → Progress; **r** re-run; **Esc** back (`main.rs:818-852`) | none | No |
| Progress | **Enter** (only if all phases complete) → Verify; **Up/Down**(**k/j**) scroll logs (`main.rs:854-871`) | none | No |
| DiskProgress | `handle_disk_progress_input` — Enter advances when complete (see `main.rs` dispatch `:382`; progress gating in `disk_progress.rs:150`) | none | No |
| Verify | **Enter** → Complete; **r** re-verify (`main.rs:873-882`) | none | No |
| Complete | **Enter** or **q** to exit; **r** to reboot when Bridged (`main.rs:884-897`) | none | No |
| Error | **r** retry (→ Progress); **Esc** back; **q** quit (`main.rs:899-909`) | none | No |

Editing-mode mechanics (Config + DiskConfig) — verbatim `src/main.rs:767-784` (Config branch):

```rust
    if app.editing {
        match key {
            KeyCode::Enter => {
                // apply field + exit edit
            }
            KeyCode::Esc => {
                // cancel edit
            }
            KeyCode::Backspace => {
                app.input_buffer.pop();
            }
            KeyCode::Char(c) => {
                app.input_buffer.push(c);
            }
            _ => {}
        }
    } else {
        match key {
            KeyCode::Up | KeyCode::Char('k') => { ... }
            KeyCode::Down | KeyCode::Char('j') => { ... }
            KeyCode::Char('e') | KeyCode::Char(' ') => { /* enter edit */ }
            KeyCode::Enter => { app.next_screen(); }  // advance when not editing
            KeyCode::Esc => app.prev_screen(),
            KeyCode::Char('q') => app.should_quit = true,
        }
    }
```

> tmux-drive recipe per the above:
> - Pure-select screens (Welcome, ModeSelect, NetworkConfig, InstallTypeSelect, DiskSelect,
>   Preflight, Progress, Verify, Complete): send `Up`/`Down` (or `k`/`j`) N times, then `Enter`.
>   NetworkConfig: send `Tab` to cross to the interface panel before `Up`/`Down` when Bridged.
> - Field screens (Config, DiskConfig): to set a field — navigate with `Down`/`j` to the row,
>   press `e` (or `Space`) to enter edit, send the literal value text, press `Enter` to apply
>   (this also clears `input_buffer` and exits edit). When all fields are set and NOT editing,
>   press `Enter` once more to advance.
> - Booleans (Install Docker / Container Runtime): type one of `yes`/`y`/`true`/`1` (truthy) or
>   anything else (falsy). Network Mode field in DiskConfig: type `bridged` else defaults to NAT
>   (`disk_config.rs:234-238`).

## 2.4 — Root / sudo

### Does the installer require root?

- The INTERACTIVE TUI path does NOT check root. `run_tui` (`src/main.rs:308-345`) goes straight
  into raw mode and the event loop; there is no `is_root()` gate. `main()` (`src/main.rs:204-305`)
  also has no root check.
- The NON-INTERACTIVE path DOES require root — `src/main.rs:980-982`:

```rust
    if !installer::is_root() {
        anyhow::bail!("non-interactive install must be run as root (use sudo)");
    }
```

### `installer::is_root()` definition — `src/installer/mod.rs:47-50`

```rust
/// Check if running as root
pub fn is_root() -> bool {
    nix::unistd::geteuid().is_root()
}
```

(`is_root()` is referenced only at `src/main.rs:980` per grep; the interactive entry never calls
it. The actual install work — which needs privilege — is performed by the spawned
`executor::run_installation` thread, `src/main.rs:830-839`. Phases like "Sudo Setup" exist
(`Phase::Sudo`, `app.rs:326`).)

### Will a `[sudo] password:` prompt appear under `sudo nqr-installer`?

No. When launched via `scripts/install/install.sh`, the script itself runs the binary under
`sudo` (`exec sudo /tmp/nqr-installer install "$@"`, see §2.5). So by the time the TUI starts,
the process is ALREADY euid 0 — `is_root()` is true and no further `sudo` password prompt is
raised by the installer for its own privileged actions. (Two internal exceptions spawn `sudo`
explicitly: the Complete-screen reboot `sudo reboot` at `src/main.rs:891`, and whatever the
executor runs internally; if the parent is already root these are non-interactive.) The only
place a `[sudo] password:` prompt can surface is the initial `sudo` invocation in `install.sh`
line 53 if the user is not already root and has no cached sudo credentials.

## 2.5 — Release artifact names + download/run flow

### Installer asset filename — `nqr-installer-x86_64-linux-musl`

Build + rename — `.github/workflows/release.yml:171-195`:

```yaml
      - name: Build installer (static musl)
        run: cargo build --release --target x86_64-unknown-linux-musl -p nqr-installer
...
      - name: Rename binaries with target suffix
        run: |
          cp target/x86_64-unknown-linux-musl/release/manager nqrust-manager-x86_64-linux-musl
          cp target/x86_64-unknown-linux-musl/release/agent nqrust-agent-x86_64-linux-musl
          cp target/x86_64-unknown-linux-musl/release/guest-agent nqrust-guest-agent-x86_64-linux-musl
          cp target/x86_64-unknown-linux-musl/release/nqr-installer nqr-installer-x86_64-linux-musl
```

Installer-scripts tarball (`nqrust-installer.tar.gz`, bundles `install.sh`) —
`.github/workflows/release.yml:846-854`:

```yaml
      - name: Package installer scripts
        run: |
          tar czf nqrust-installer.tar.gz \
            scripts/install/install.sh \
            scripts/install/uninstall.sh \
            scripts/install/README.md \
            scripts/install/lib/ \
            scripts/install/systemd/ \
            scripts/install/sudoers.d/
```

Final published assets (the `softprops/action-gh-release` step) —
`.github/workflows/release.yml:1050-1071`:

```yaml
      - name: Create GitHub Release
        uses: softprops/action-gh-release@v1
        with:
          tag_name: ${{ steps.version.outputs.version }}
          name: Release ${{ steps.version.outputs.version }}
          body_path: ${{ steps.release_notes.outputs.notes_file }}
          draft: false
          prerelease: ${{ steps.version.outputs.prerelease }}
          files: |
            release/nqrust-manager-x86_64-linux-musl
            release/nqrust-agent-x86_64-linux-musl
            release/nqrust-guest-agent-x86_64-linux-musl
            release/nqr-installer-x86_64-linux-musl
            release/nqrust-ui.tar.gz
            release/nqrust-installer.tar.gz
            release/checksums.txt
            release/release-manifest.json
            release/vmlinux-5.10.fc.bin
            release/alpine-3.18-minimal.ext4
            release/busybox-1.35.ext4
            release/ubuntu-24.04-minimal.ext4
            release/node-runtime.ext4
```

(Only x86_64 musl is built — no aarch64 installer asset. Tag = `steps.version.outputs.version`,
e.g. `v0.x.y`.)

### Download URL pattern + fetch-and-run — `scripts/install/install.sh` (complete, verbatim)

```bash
#!/usr/bin/env bash
# NQR-MicroVM Quick Installer
# Downloads and runs the Rust TUI installer

set -e

REPO="NexusQuantum/NQRust-MicroVM"
INSTALLER_URL="https://github.com/${REPO}/releases/latest/download/nqr-installer-x86_64-linux-musl"

echo "╔════════════════════════════════════════════════╗"
echo "║  NQR-MicroVM Installer                         ║"
echo "║  Powered by Rust + Ratatui TUI                 ║"
echo "╚════════════════════════════════════════════════╝"
echo ""
echo "Downloading NQR-MicroVM installer..."

# Download installer to /tmp
if ! curl -fsSL "${INSTALLER_URL}" -o /tmp/nqr-installer 2>/tmp/nqr-installer-download.err; then
    echo "Error: Failed to download installer from ${INSTALLER_URL}"
    ...
    echo "  cargo build --release -p nqr-installer"
    echo "  sudo ./target/release/nqr-installer install"
    ...
    exit 1
fi

# Verify the file is not empty and is executable
if [ ! -s /tmp/nqr-installer ]; then
    echo "Error: Downloaded file is empty"
    rm -f /tmp/nqr-installer
    exit 1
fi

chmod +x /tmp/nqr-installer

echo "Starting installer..."
echo ""

# Run installer with all arguments passed through
exec sudo /tmp/nqr-installer install "$@"
```

Key facts for the artifact resolver:
- Repo slug: **`NexusQuantum/NQRust-MicroVM`** (`install.sh:7`).
- Download URL: **`https://github.com/NexusQuantum/NQRust-MicroVM/releases/latest/download/nqr-installer-x86_64-linux-musl`** (`install.sh:8`) — uses the `/releases/latest/download/` redirect.
- Downloaded to `/tmp/nqr-installer`, `chmod +x`, then **`exec sudo /tmp/nqr-installer install "$@"`** (`install.sh:53`) — i.e. it ALWAYS runs the `install` subcommand (interactive TUI) under `sudo`, forwarding extra args.
- From-source fallback printed on download failure: `cargo build --release -p nqr-installer` then `sudo ./target/release/nqr-installer install` (`install.sh:29-30`).
- The release-manifest JSON also embeds per-binary download URLs of the form `https://github.com/<repo>/releases/download/<version>/nqrust-manager-x86_64-linux-musl` etc. (`release.yml:928-936`).

> NOTE: There is a SECOND install path `scripts/airgap/install.sh` (air-gapped) that the agent
> may need depending on `--airgap`; not quoted here. The CLI also supports `nqr-installer
> install --non-interactive ...` and `nqr-installer disk-install ...` (`src/main.rs:207-299`)
> for headless drives — non-interactive REQUIRES root (`src/main.rs:980-982`).
