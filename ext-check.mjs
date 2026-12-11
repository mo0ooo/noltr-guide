#!/usr/bin/env node
// 외부 게임(다른 사람 GitHub 리포)이 noltr 가이드를 지켰는지 검사한다.
// 이 파일 하나만 있으면 돌아간다(Node 22+, git, docker). 외부 개발자에게 그대로 보내도 된다.
//
//   node ext-check.mjs [폴더]                       폴더를 검사 (기본: 현재 폴더)
//   node ext-check.mjs --repo <주소> [--commit <sha>] 리포를 받아 그 커밋을 검사
//                                                    (커밋을 빼면 기본 브랜치 최신 커밋)
// 옵션
//   --no-run            규칙만 보고 docker 빌드·기동 시험은 건너뜀
//   --platform <p>      빌드 플랫폼 (예: linux/arm64, 서버와 같게 시험할 때. qemu 필요)
//   --json              결과를 JSON 한 줄로 출력 (다른 도구가 읽을 때)
//
// 하는 일
//   1. noltr.json, Dockerfile 등 가이드 규칙 확인
//   2. docker build
//   3. 서버와 같은 제한(메모리, CPU 1개, 프로세스 수, no-new-privileges)으로 띄워
//      정해진 포트가 HTTP로 응답하는지, 몇 초 뒤에도 살아 있는지 확인
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, lstatSync, realpathSync, mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

export const LIMITS = {
  memDefault: "256m",
  memMaxMb: 512,
  cpus: "1",
  pids: 256,
  bootSeconds: 90,
  // 모든 권한을 빼고 웹 서버에 흔히 필요한 것만 돌려준다(NET_RAW 등은 없음). 서버와 같다.
  capAdd: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID", "NET_BIND_SERVICE", "KILL"],
};

const KNOWN_KEYS = ["title", "description", "icon", "tags", "author", "port", "memLimit", "data", "dockerfile"];
const SHA_RE = /^[0-9a-f]{40}$/;
// 받을 수 있는 리포 주소.
export const REPO_RE = /^(https:\/\/[A-Za-z0-9.-]+\/|git@[A-Za-z0-9.-]+:|ssh:\/\/)[A-Za-z0-9._~:\/@-]+$/;

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  return r;
}

function memMb(v) {
  const m = /^(\d+)([mg])$/.exec(v);
  if (!m) return null;
  return Number(m[1]) * (m[2] === "g" ? 1024 : 1);
}

// 리포 주소의 커밋을 임시 폴더로 받는다. 서버와 같은 방식(얕은 fetch, 서브모듈·LFS 없음).
export function fetchRepo(repo, commit) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (!commit) {
    const r = sh("git", ["ls-remote", repo, "HEAD"], { env });
    if (r.status !== 0) throw new Error(`리포를 읽지 못했습니다: ${repo}\n${r.stderr.trim()}`);
    commit = r.stdout.split(/\s/)[0];
  }
  if (!SHA_RE.test(commit)) throw new Error(`커밋은 40자리 전체 SHA여야 합니다: ${commit}`);
  const dir = mkdtempSync(join(tmpdir(), "noltr-ext-"));
  const git = (...a) => sh("git", ["-C", dir, ...a], { env });
  git("init", "-q");
  git("remote", "add", "origin", repo);
  const f = git("fetch", "-q", "--depth", "1", "origin", commit);
  if (f.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`커밋을 받지 못했습니다: ${repo} ${commit}\n${f.stderr.trim()}`);
  }
  git("checkout", "-q", "--detach", "FETCH_HEAD");
  return { dir, commit };
}

// 텍스트 필드에 줄바꿈 같은 제어 문자가 들어가면 생성 파일(YAML 등)을 깨뜨릴 수 있어 막는다.
const CTRL_RE = /[\u0000-\u001f\u007f\u2028\u2029]/;
const DATA_RE = /^\/[A-Za-z0-9._\/-]+$/;
const DOCKERFILE_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

// noltr.json 내용(객체)만 보고 검사한다. 파일 시스템을 보지 않으므로 등록 목록을 다시 검사할 때도 쓴다.
// { errors, warnings, manifest } (manifest 는 기본값을 채운 값)
export function validateManifest(m, label = "noltr.json") {
  const errors = [];
  const warnings = [];
  if (!m || typeof m !== "object" || Array.isArray(m)) return { errors: [`${label} 은 객체여야 합니다.`], warnings, manifest: null };
  const str = (k, max, required) => {
    const v = m[k];
    if (v === undefined) {
      if (required) errors.push(`${label}: ${k} 가 필요합니다.`);
      return;
    }
    if (typeof v !== "string" || !v.trim() || CTRL_RE.test(v)) errors.push(`${label}: ${k} 는 줄바꿈 없는 문자열이어야 합니다.`);
    else if ([...v].length > max) errors.push(`${label}: ${k} 는 ${max}자 이하여야 합니다.`);
  };
  str("title", 40, true);
  str("description", 120, false);
  str("author", 30, false);
  str("icon", 4, false);
  if (m.tags !== undefined) {
    if (!Array.isArray(m.tags) || m.tags.length > 5 || m.tags.some((t) => typeof t !== "string" || !t.trim() || CTRL_RE.test(t) || [...t].length > 12))
      errors.push(`${label}: tags 는 12자 이하 문자열 5개까지입니다.`);
  }
  const port = m.port ?? 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push(`${label}: port 는 1~65535 정수여야 합니다.`);
  const memLimit = m.memLimit ?? LIMITS.memDefault;
  const mb = typeof memLimit === "string" ? memMb(memLimit) : null;
  if (mb === null) errors.push(`${label}: memLimit 은 "256m" 같은 형식이어야 합니다.`);
  else if (mb > LIMITS.memMaxMb) errors.push(`${label}: memLimit 은 ${LIMITS.memMaxMb}m 이하여야 합니다.`);
  if (m.data !== undefined) {
    const d = m.data;
    if (typeof d !== "string" || !DATA_RE.test(d) || d.split("/").some((x) => x === ".." || x === ".") || d.replace(/\/+$/, "") === "")
      errors.push(`${label}: data 는 "/data" 같은 컨테이너 안 절대 경로여야 합니다("/"는 안 됨).`);
  }
  const dockerfile = m.dockerfile ?? "Dockerfile";
  if (typeof dockerfile !== "string" || !DOCKERFILE_RE.test(dockerfile) || dockerfile.split("/").some((x) => x === ".." || x === "."))
    errors.push(`${label}: dockerfile 은 리포 안 상대 경로여야 합니다.`);
  for (const k of Object.keys(m)) if (!KNOWN_KEYS.includes(k)) warnings.push(`${label}: 모르는 필드 ${k} 는 무시됩니다.`);
  if (errors.length) return { errors, warnings, manifest: null };
  const manifest = {
    title: m.title,
    // 비어 있으면 넣지 않는다(빈 문자열은 목록을 다시 검사할 때 거부된다).
    ...(m.description !== undefined ? { description: m.description } : {}),
    icon: m.icon ?? "🎮",
    tags: m.tags ?? [],
    ...(m.author !== undefined ? { author: m.author } : {}),
    port,
    memLimit,
    ...(m.data ? { data: m.data } : {}),
    dockerfile,
  };
  return { errors, warnings, manifest };
}

// 리포 안의 일반 파일인지. 심볼릭 링크는 받지 않는다(검사하는 PC의 다른 파일을 읽게 만들 수 있어서).
function regularFile(dir, rel) {
  const p = join(dir, rel);
  let st;
  try {
    st = lstatSync(p);
  } catch {
    return "없음";
  }
  if (st.isSymbolicLink()) return "심볼릭 링크";
  if (!st.isFile()) return "파일 아님";
  if (st.size > 1024 * 1024) return "1MB 초과";
  // 중간 폴더가 링크인 경우도 막는다.
  if (!realpathSync(p).startsWith(realpathSync(dir) + sep)) return "리포 밖을 가리킴";
  return null;
}

// 폴더 검사. { errors, warnings, manifest }
export function lint(dir) {
  const warnings = [];
  const bad = regularFile(dir, "noltr.json");
  if (bad) return { errors: [`리포 맨 위의 noltr.json 이 일반 파일이 아닙니다(${bad}).`], warnings, manifest: null };
  let m;
  try {
    m = JSON.parse(readFileSync(join(dir, "noltr.json"), "utf8"));
  } catch {
    return { errors: ["noltr.json 이 올바른 JSON 이 아닙니다."], warnings, manifest: null };
  }
  const v = validateManifest(m);
  const errors = v.errors;
  warnings.push(...v.warnings);
  const port = v.manifest?.port;
  const dockerfile = v.manifest?.dockerfile;
  if (dockerfile) {
    const badDf = regularFile(dir, dockerfile);
    if (badDf) errors.push(`${dockerfile} 이 일반 파일이 아닙니다(${badDf}). 리포 맨 위에 Dockerfile 을 두세요.`);
    else {
      const text = readFileSync(join(dir, dockerfile), "utf8");
      if (/--platform=\S*(amd64|x86_64|386)/i.test(text))
        errors.push(`${dockerfile}: amd64 플랫폼을 고정하면 서버(ARM64)에서 돌지 않습니다. --platform 을 빼세요.`);
      if (/^\s*#\s*syntax\s*=/im.test(text))
        errors.push(`${dockerfile}: # syntax= 지시어(외부 빌드 프런트엔드)는 쓸 수 없습니다.`);
      // bind 외의 마운트(cache/secret/ssh/tmpfs)와 변수로 만든 마운트는 막는다.
      const mounts = [...text.matchAll(/--mount[=\s]+(\S+)/gi)].map((x) => x[1]);
      if (mounts.some((v) => v.includes("$") || !/(^|,)type=bind(,|$)/i.test(v)))
        errors.push(`${dockerfile}: RUN --mount 는 type=bind 만 쓸 수 있습니다(변수 사용 불가).`);
      const froms = [...text.matchAll(/^\s*FROM\s+(?:--\S+\s+)*(\S+)/gim)].map((x) => x[1]);
      if (froms.some((f) => /:latest$/.test(f) || (!f.includes(":") && !f.includes("@") && f.toLowerCase() !== "scratch" && !/^\$/.test(f))))
        warnings.push(`${dockerfile}: FROM 이미지에 버전 태그(예: node:22-alpine)를 붙이세요. latest 는 빌드할 때마다 달라집니다.`);
      const exposed = [...text.matchAll(/^\s*EXPOSE\s+(.+)$/gim)].flatMap((x) => x[1].split(/\s+/)).map((p) => parseInt(p, 10));
      if (exposed.length && !exposed.includes(port)) warnings.push(`${dockerfile}: EXPOSE(${exposed.join(", ")}) 가 noltr.json 의 port(${port}) 와 다릅니다.`);
    }
  }

  if (existsSync(join(dir, ".gitmodules"))) errors.push(".gitmodules: 서브모듈은 받지 않습니다. 필요한 코드는 리포 안에 넣으세요.");
  const ga = join(dir, ".gitattributes");
  if (!regularFile(dir, ".gitattributes") && /filter=lfs/.test(readFileSync(ga, "utf8"))) errors.push(".gitattributes: Git LFS 파일은 받지 않습니다.");
  for (const f of readdirSync(dir)) {
    if (/^(docker-)?compose\.ya?ml$/.test(f)) warnings.push(`${f}: noltr는 이 파일을 쓰지 않습니다(포트·볼륨·네트워크는 noltr가 정합니다).`);
    if (/^\.env(\..*)?$/.test(f) && f !== ".env.example") warnings.push(`${f}: 비밀값 파일이 리포에 들어 있습니다. 공개되면 안 되는 값이면 지우고 키를 바꾸세요.`);
  }
  return { errors, warnings, manifest: errors.length ? null : v.manifest };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 빌드하고 서버와 같은 제한으로 띄워 본다. 실패하면 이유 문자열 배열을 돌려준다.
export async function trial(dir, manifest, { platform, log = () => {} } = {}) {
  const errors = [];
  const id = `noltr-check-${randomBytes(4).toString("hex")}`;
  const docker = (...a) => sh("docker", a);
  if (docker("version", "--format", "{{.Server.Version}}").status !== 0) return ["docker 에 연결하지 못했습니다. Docker 를 켜고 다시 실행하세요."];

  log(`빌드 중 (${manifest.dockerfile})...`);
  const b = docker("build", "-q", "-f", join(dir, manifest.dockerfile), "-t", id, ...(platform ? ["--platform", platform] : []), dir);
  if (b.status !== 0) return [`docker build 실패:\n${(b.stderr || b.stdout).trim().split("\n").slice(-30).join("\n")}`];

  try {
    log("기동 시험 중...");
    const run = docker(
      "run", "-d", "--name", id,
      "--memory", manifest.memLimit, "--memory-swap", manifest.memLimit, "--cpus", LIMITS.cpus, "--pids-limit", String(LIMITS.pids),
      "--security-opt", "no-new-privileges:true",
      "--cap-drop", "ALL", ...LIMITS.capAdd.flatMap((c) => ["--cap-add", c]),
      ...(manifest.data ? ["-v", manifest.data] : []),
      "-p", `127.0.0.1::${manifest.port}`,
      ...(platform ? ["--platform", platform] : []),
      id,
    );
    if (run.status !== 0) return [`컨테이너를 띄우지 못했습니다:\n${run.stderr.trim()}`];
    const hostPort = docker("port", id, `${manifest.port}/tcp`).stdout.trim().split("\n")[0]?.split(":").pop();
    const url = `http://127.0.0.1:${hostPort}/`;
    const deadline = Date.now() + LIMITS.bootSeconds * 1000;
    let status = null;
    while (Date.now() < deadline) {
      const st = docker("inspect", "-f", "{{.State.Running}}", id).stdout.trim();
      if (st !== "true") break;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "manual" });
        status = res.status;
        break;
      } catch {
        await sleep(1000);
      }
    }
    if (status === null) errors.push(`${LIMITS.bootSeconds}초 안에 포트 ${manifest.port} 에서 HTTP 응답이 없었습니다. 0.0.0.0 에서 듣는지, noltr.json 의 port 가 맞는지 확인하세요.`);
    else if (status >= 500) errors.push(`첫 화면(/)이 ${status} 를 돌려줬습니다.`);
    else {
      await sleep(3000);
      if (docker("inspect", "-f", "{{.State.Running}}", id).stdout.trim() !== "true") errors.push("응답한 뒤 컨테이너가 꺼졌습니다.");
      else log(`응답 확인: GET / → ${status}`);
    }
    if (errors.length) {
      const oom = docker("inspect", "-f", "{{.State.OOMKilled}}", id).stdout.trim();
      if (oom === "true") errors.push(`메모리 한도(${manifest.memLimit})를 넘어 강제 종료됐습니다.`);
      const logs = docker("logs", "--tail", "30", id);
      errors.push(`컨테이너 로그(마지막 30줄):\n${(logs.stdout + logs.stderr).trim()}`);
    }
  } finally {
    docker("rm", "-f", "-v", id);
    docker("rmi", "-f", id);
  }
  return errors;
}

// 전체 검사. dir 또는 repo(+commit) 중 하나.
export async function checkExternal({ dir, repo, commit, run = true, platform, log = () => {} }) {
  let tmp = null;
  try {
    if (repo) {
      log(`받는 중: ${repo} ${commit ?? "(기본 브랜치)"}`);
      ({ dir: tmp, commit } = fetchRepo(repo, commit));
      dir = tmp;
    }
    const { errors, warnings, manifest } = lint(resolve(dir));
    if (!errors.length && run) errors.push(...(await trial(resolve(dir), manifest, { platform, log })));
    return { ok: errors.length === 0, commit: commit ?? null, errors, warnings, manifest };
  } catch (e) {
    return { ok: false, commit: commit ?? null, errors: [e.message], warnings: [], manifest: null };
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

export function report(r, out = console) {
  for (const w of r.warnings) out.log(`경고: ${w}`);
  for (const e of r.errors) out.error(`오류: ${e}`);
  if (r.ok) out.log(`통과${r.commit ? ` (커밋 ${r.commit})` : ""}: ${r.manifest.title}`);
  else out.error("통과하지 못했습니다. 가이드를 확인하세요.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const flag = (name) => {
    const i = args.indexOf(name);
    if (i >= 0) args.splice(i, 1);
    return i >= 0;
  };
  const repo = opt("--repo");
  const commit = opt("--commit");
  const platform = opt("--platform");
  const json = flag("--json");
  const run = !flag("--no-run");
  const dir = args[0] ?? ".";
  const r = await checkExternal({ dir, repo, commit, run, platform, log: json ? () => {} : (s) => console.log(s) });
  if (json) console.log(JSON.stringify(r));
  else report(r);
  process.exit(r.ok ? 0 : 1);
}
