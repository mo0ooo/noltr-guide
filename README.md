# noltr 외부 게임 가이드

[noltr](https://noltr.bat.sarl)에 자기 웹 게임을 올리고 싶은 개발자를 위한 공개 가이드입니다.
게임은 여러분의 GitHub 리포에 그대로 두고, noltr는 그 리포의 **커밋 하나**를 받아 `https://<이름>.noltr.bat.sarl`에서 서비스합니다.

## 들어 있는 것

| 파일 | 내용 |
|---|---|
| [GUIDE.md](GUIDE.md) | 규칙 전부: 리포 구조, `noltr.json`, 컨테이너 규칙, 검사, 등록, 업데이트 |
| [ext-check.mjs](ext-check.mjs) | 검사기. 파일 하나로 동작합니다(Node 22+, Git, Docker) |
| [examples/external-app](examples/external-app) | 규칙을 지킨 가장 작은 예시 |

## 빠른 시작

```bash
# 1. 예시를 내 리포 맨 위로 복사하거나, 내 게임에 Dockerfile 과 noltr.json 을 만든다
# 2. 이 리포의 ext-check.mjs 를 받아 내 리포 폴더에서 검사한다
node <경로>/ext-check.mjs .
# 3. "통과"가 나오면 커밋을 올리고, 리포 주소와 커밋 SHA 를 운영자(주인)에게 보낸다
git rev-parse HEAD
```

자세한 규칙은 [GUIDE.md](GUIDE.md)를 읽어 주세요.

## 이 리포에 대해

- 이 리포는 noltr 본 리포에서 자동으로 내보낸 사본입니다. 여기로 온 PR은 반영되지 않을 수 있습니다.
  가이드가 틀렸거나 막히는 곳이 있으면 이슈로 알려 주세요. 게임 등록 요청은 이슈가 아니라 운영자에게 직접 보내 주세요.
- 규칙은 바뀔 수 있습니다. 등록이나 업데이트를 요청하기 전에 최신 `ext-check.mjs`로 다시 검사해 주세요.

## 라이선스

가이드, 검사기, 예시는 [MIT 라이선스](LICENSE)입니다. 예시를 복사해 자기 게임의 시작점으로 써도 됩니다.
