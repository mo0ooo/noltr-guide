# noltr 외부 게임 가이드

자기 GitHub 리포에서 만든 웹 게임을 noltr(https://noltr.bat.sarl)에 올리고 싶은 개발자를 위한 문서입니다.
이 규칙을 지키면 noltr 운영자(주인)가 리포를 검사한 뒤 `https://<이름>.noltr.bat.sarl` 주소로 서비스합니다.

## 한눈에 보기

1. 리포 맨 위에 `Dockerfile`과 `noltr.json`을 둔다.
2. 컨테이너는 HTTP 하나만 연다. 포트는 `noltr.json`의 `port`.
3. 서버는 **ARM64(aarch64)** 리눅스다. Dockerfile은 플랫폼을 고정하지 않는다.
4. 오래 남길 데이터는 `noltr.json`의 `data` 폴더 한 곳에만 쓴다.
5. 게임 리포 폴더에서 `node <경로>/ext-check.mjs .`로 스스로 검사해 통과하면 운영자에게 리포 주소와 커밋을 알려 준다.

검사기 `ext-check.mjs`와 가장 작은 예시 `examples/external-app`이 이 가이드와 함께 있습니다.
예시 폴더 내용을 새 리포 맨 위에 그대로 두면 바로 검사를 통과합니다.

## 리포 구조

```
your-game/
  noltr.json      필수. 이름, 설명, 포트 등
  Dockerfile      필수. 리포 맨 위 (noltr.json 의 dockerfile 로 바꿀 수 있음)
  ...             나머지는 자유 (언어, 프레임워크 상관없음)
```

- 빌드 컨텍스트는 리포 맨 위입니다. `docker build -f Dockerfile .` 그대로 빌드됩니다.
- 서브모듈(`.gitmodules`)과 Git LFS 파일은 받지 않습니다. 필요한 파일은 리포에 직접 넣으세요.
- `docker-compose.yml`은 쓰지 않습니다. 포트 게시, 볼륨, 네트워크는 noltr가 정합니다. 컨테이너 하나로 돌아가야 합니다.
- 데이터베이스가 필요하면 SQLite처럼 같은 컨테이너 안에서 돌아가는 것을 쓰고 파일을 `data` 폴더에 둡니다.

## noltr.json

```json
{
  "title": "방명록 예시",
  "description": "방문할 때마다 숫자가 올라갑니다.",
  "icon": "📒",
  "tags": ["예시"],
  "author": "내 이름",
  "port": 3000,
  "memLimit": "128m",
  "data": "/data"
}
```

| 필드 | 필수 | 설명 |
|---|---|---|
| `title` | O | 목록에 보이는 이름 (40자 이하) |
| `description` | | 한 줄 설명 (120자 이하) |
| `icon` | | 이모지 하나 (기본 🎮) |
| `tags` | | 12자 이하 태그 5개까지 |
| `author` | | 목록 카드에 "by ..."로 보이는 제작자 이름 (30자 이하) |
| `port` | | 컨테이너 안에서 듣는 HTTP 포트 (기본 80) |
| `memLimit` | | 메모리 한도. 기본 `256m`, 최대 `512m` |
| `data` | | 재배포해도 남는 폴더. 컨테이너 안 절대 경로 (예: `/data`) |
| `dockerfile` | | Dockerfile 경로 (리포 기준, 기본 `Dockerfile`) |

주소의 이름(`<이름>.noltr.bat.sarl`)은 운영자가 정합니다. 원하는 이름이 있으면 같이 알려 주세요.

## 컨테이너 규칙

- **HTTP 하나만**: `0.0.0.0:<port>`에서 듣습니다(`127.0.0.1`이면 밖에서 닿지 않습니다).
  HTTPS는 noltr 앞단이 처리하니 컨테이너는 평문 HTTP면 됩니다. WebSocket도 같은 포트로 됩니다.
- **첫 화면**: `GET /`이 90초 안에 500 미만으로 응답해야 합니다.
- **ARM64**: 서버가 ARM64에서 직접 빌드합니다. `FROM --platform=linux/amd64`처럼 고정하지 마세요.
  네이티브 모듈(예: `better-sqlite3`, `sharp`)은 Dockerfile 안에서 설치·빌드되게 하고, 내 PC에서 만든 `node_modules`나 바이너리를 리포에 넣지 마세요.
  확인하려면 `node ext-check.mjs . --platform linux/arm64` (qemu가 있어야 합니다).
- **자원 한도**: 메모리는 `memLimit`(스왑 없음), CPU 1개, 프로세스 256개. 넘으면 강제 종료됩니다. 빌드는 메모리 2GB 안에서 끝나야 합니다.
- **권한**: `no-new-privileges`, 리눅스 권한(capability)은 `CHOWN DAC_OVERRIDE FOWNER SETGID SETUID NET_BIND_SERVICE KILL`만 있습니다(raw 소켓 등 없음).
  가능하면 `USER`로 root가 아닌 사용자로 실행하세요.
- **Dockerfile 제한**: `# syntax=` 지시어는 쓸 수 없고, `RUN --mount`는 `type=bind`만 쓸 수 있습니다(변수 사용 불가).
  `FROM`에는 버전 태그(예: `node:22-alpine`)를 붙이고, 패키지는 lock 파일로 버전을 고정하세요. 빌드할 때마다 결과가 달라지면 안 됩니다.
- **파일**: `noltr.json`과 Dockerfile은 심볼릭 링크가 아닌 일반 파일이어야 합니다.
- **데이터**: 컨테이너를 다시 만들면 `data` 폴더 밖의 파일은 사라집니다. 업로드, 저장 데이터, SQLite 파일은 모두 `data`에 둡니다.
  root가 아닌 사용자로 실행하면 Dockerfile에서 `data` 폴더를 미리 만들고 소유자를 바꿔 두세요(예시 참고).
- **네트워크**: 인터넷으로 나가는 연결(외부 API 등)은 됩니다. noltr 내부(서버 자체, 다른 게임)로는 연결할 수 없습니다.
- **주소**: 게임은 `https://<이름>.noltr.bat.sarl/` 맨 위 경로에서 돌아갑니다. 다른 경로 아래에 둘 필요는 없습니다.
- **비밀값**: API 키, 비밀번호를 리포에 넣지 마세요. 필요하면 운영자와 따로 이야기합니다.
- **로그**: 표준 출력으로 남깁니다. 오래된 로그는 자동으로 지워집니다.

## 스스로 검사하기

이 가이드와 함께 있는 `ext-check.mjs` 파일 하나로 검사합니다(어느 폴더에 두어도 됩니다). Node 22 이상, Git, Docker가 있어야 합니다.

```bash
node ext-check.mjs .                                         # 지금 폴더 (ext-check.mjs 를 게임 리포에 복사해 둔 경우)
node ext-check.mjs --repo https://github.com/나/게임 --commit <SHA>   # 올린 커밋
```

noltr.json과 Dockerfile 규칙을 보고, 빌드한 뒤 서버와 같은 한도로 띄워 첫 화면이 응답하는지 확인합니다.
`통과`가 나오면 다음 단계로 갑니다.

## 등록 요청

운영자(주인)에게 아래를 보내 주세요. 등록 요청은 가이드 리포의 이슈가 아니라 운영자에게 직접 보냅니다.

1. 리포 주소 (예: `https://github.com/나/게임`)
2. 등록할 커밋의 전체 SHA (`git rev-parse HEAD`)
3. 원하는 주소 이름 (선택)

리포는 **공개**를 권장합니다. 비공개라면 운영자가 주는 읽기 전용 배포 키(Deploy key)를
리포의 Settings → Deploy keys에 등록해 주세요(쓰기 권한은 켜지 마세요).

운영자가 코드를 훑어보고 검사를 돌린 뒤 등록합니다. 등록 후 배포되면 주소로 접속할 수 있습니다.

## 업데이트

noltr는 등록한 **커밋 하나**를 고정해서 씁니다. 리포에 새 코드를 올려도 자동으로 바뀌지 않습니다.
새 버전을 올리려면 검사를 통과한 새 커밋의 SHA를 운영자에게 알려 주세요. 운영자가 다시 검사하고 갱신합니다.

- `data` 폴더는 업데이트해도 그대로 남습니다. 저장 형식을 바꾸면 이전 데이터를 읽을 수 있게 직접 옮겨 주세요.
- `data` 경로를 바꾸면 이전 데이터가 보이지 않습니다. 바꾸지 마세요.
- 리포를 지우거나 등록한 커밋을 지우면(강제 푸시 등) 새 서버에 다시 배포할 수 없게 됩니다. 등록한 커밋은 남겨 두세요.

## 내려가는 경우

규칙을 어기거나, 서버나 다른 이용자에게 해가 되거나, 운영자가 판단하기에 noltr에 맞지 않으면 예고 없이 내릴 수 있습니다.
