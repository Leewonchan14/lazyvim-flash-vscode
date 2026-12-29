# SPEC — 한글 입력 → 두벌식 영문 키 변환 (flash input)

Status: 구현 명세. 대상 repo `~/projects/lazyvim-flash-vscode`, 기준 `main` `757a253` (v0.5.2).
버전 범프·커밋·푸시·릴리스는 하지 않는다(소유자 지시가 있을 때만).
금지: §5 파일 소유권 표에 없는 파일 편집, `git commit/push/rebase/reset/amend`, 버전 올리기, 이 명세에 없는 동작 변경.

## 0. 목표 (소유자 요청 원문 요지)

- flash 중 **한글 입력이 들어오면 영문으로 인식**한다: `한` → 검색어에 `gks` 가 입력된다.
- **라벨 선택 때도** 한글 자모를 영문으로 인식한다: `ㅁ` → 라벨 `a` 선택.
- **한국어를 입력할 때(음절 조합 중) 라벨이 선택되어 의도치 않은 hint 로 커서가 이동하면 안 된다.**
- 어떤 경우에도 flash 중 문서가 편집되면 안 된다(기존 안전 규칙 유지).

기존(v0.5.2) 계약: `handleType` 이 `stripHangulText` 로 한글을 버리고, `compositionStart`/`compositionEnd`/`replacePreviousChar` 는 flash 중 no-op, 한글 검색은 ASCII 두벌식/초성 키로만.

## 0.1 개정 — 조합 중 라벨 선택 (v0.5.4)

아래 §1.3, §3.4, §4 의 "`compositionEnd` 까지 보류" 계약은 다음으로 대체한다.

- IME 는 단독 자모를 다음 키가 올 때까지 조합 상태로 두므로, `compositionEnd` 만 기다리면 라벨을 눌러도 커서가 움직이지 않는다.
- 조합 갱신이 검색어에 **정확히 한 키**를 더하고 그 키가 현재 라벨이면 보류한다. 단독 자모(`ㅁ`)와 받침(`하`→`함`) 모두 해당한다.
- 보류 중 음절이 자라면 검색어로 이어간다. `COMPOSITION_LABEL_HOLD_MS`(250ms) 동안 그대로거나 `compositionEnd` 가 오면 라벨을 선택한다. 검색어가 없는 line/word/scope 모드는 기다리지 않는다.
- 조합 중에 flash 가 끝나면 그 조합의 나머지 `replacePreviousChar`/`compositionType`/`compositionEnd` 는 버린다. 점프로 커서가 옮겨지면 VS Code 는 `replacePreviousChar` 대신 `compositionType` 을 보낸다.

## 0.2 개정 — 조합 drain 해제 규칙 (Unreleased)

§0.1 의 "나머지 조합 이벤트는 버린다"를 다음처럼 구체화한다(v0.5.5).

- flash 가 조합 중에 끝나면 `drainingComposition` 이 켜지고, 그 상태에서는 남은 조합 이벤트를 문서로 보내지 않는다: 한글 `type`, `replacePreviousChar`, `compositionType`, `compositionEnd`.
- drain 은 **새 `compositionStart` 또는 한글이 아닌 `type` 에서만** 풀린다. 한글 `type` 과 `compositionEnd` 는 버리기만 하고 drain 을 유지한다(남은 커밋 델타가 `compositionEnd` 뒤에 도착하는 순서를 막는다).
- drain 중 빈 문자열 `type` 은 아무것도 하지 않는다. drain 이 풀린 뒤의 비-flash 동작은 기존과 같다(`default:*` 전달).

## 1. 새 계약 요약

1. flash 중 들어오는 한글 텍스트는 **두벌식 영문 키열로 변환**되어 일반 영문 입력과 똑같이 처리된다: `한`→`gks`, `한글`→`gksrmf`, 호환 자모 `ㅁ`→`a`.
2. 변환 결과가 **1글자**면 기존 단일 문자 입력 규칙을 탄다(활성 라벨이면 점프 — `ㅁ`→`a`, `ㅎ`→`g`). **2글자 이상**이면 라벨 검사를 하지 않고 검색어에 통째로 붙는다(`한`→`gks` 의 첫 키 `g` 가 라벨 `g` 로 점프하지 않는다).
3. IME 조합(`compositionStart` … `compositionEnd`) 동안 검색어는 매 조합 갱신마다 `compositionBase + hangulToKeys(compositionTail)` 로 미러링되고, **조합 중에는 라벨 점프가 절대 일어나지 않는다.** 조합 tail 의 키가 1글자이고 그 글자가 현재 라벨과 같으면 "보류(pending)" 상태로 두어 검색어·라벨을 바꾸지 않는다. 조합이 더 큰 음절로 자라면(`replacePreviousChar`) 보류를 풀고 정상 갱신, 단독 자모로 커밋되면(`compositionEnd`) 그 라벨을 선택한다.
4. 초성/자모 매처(`jamoQuery`/`chosungQuery`)는 **대문자 두벌식 키**(R E Q T W O P …)도 키열로 받아들인다 — IME 로 `까`(`Rk`), `있어`(`dlTdj`)를 입력해도 매치된다. 그 밖의 대문자 라틴은 기존대로 자모 경로를 끈다(`jamoQuery('Flash') === null` 유지, `chosungQuery('A') === null` 유지).

## 2. `src/core/hangul.ts`

### 2.1 `hangulToKeys(text: string): string` — 신규 export

- 음절 U+AC00..U+D7A3: `INITIAL_KEYS[initial] + MEDIAL_KEYS[medial] + FINAL_KEYS[final]` (기존 `hangulCell` 경로).
- 호환 자모 U+3131..U+3163: `COMPATIBILITY_JAMO` 의 `keys` (겹자모는 2키, 예 `ㅘ`→`hk`, `ㄳ`→`rt`).
- 그 밖의 문자(라틴·숫자·공백·문장부호·이모지 등): 코드 그대로 통과(서로게이트 쌍 보존).
- 위 둘에 없는 Hangul script 문자(결합 자모 U+1100–11FF, 확장 A/B U+A960–A97F·U+D7B0–D7FF, 반각 U+FFA0–FFDC 등): **버린다**.
- 빈 문자열 → `''`.

고정 예제(단위 테스트와 구현이 정확히 이 값이어야 한다):

| 입력 | `hangulToKeys` |
| --- | --- |
| `한` | `gks` |
| `한글` | `gksrmf` |
| `값` | `rkqt` |
| `밥` | `qkq` |
| `앉` | `dksw` |
| `닭` | `ekfr` |
| `까` | `Rk` |
| `ㅁ` | `a` |
| `ㅎ` | `g` |
| `ㅘ` | `hk` |
| `ㄳ` | `rt` |
| `ㄲ` | `R` |
| `gks한rmf` | `gksgksrmf` |
| `Flash` | `Flash` |
| `🚀한` | `🚀gks` |
| `a\u1100\uA960\uD7B0\uFFA1b` | `ab` |
| `''` | `''` |

### 2.2 `stripHangulText` 제거

- flash 입력 경로가 더 이상 쓰지 않으므로 export 와 `tests/unit/hangul.test.ts` 의 관련 테스트를 삭제한다. `grep -rn stripHangulText src tests` 결과 0건.

### 2.3 대문자 두벌식 키 허용

- `SHIFTED_JAMO_KEYS = new Set(['R','E','Q','T','W','O','P'])` — 초성/중성/종성 표에 등장하는 대문자 키.
- `jamoQuery`: ASCII `A-Z` 는 `SHIFTED_JAMO_KEYS` 에 있을 때만 키로 통과, 아니면 `null`. 소문자 `[a-z]`·한글 음절·호환 자모 처리는 기존 그대로.
  - `jamoQuery('Rk') === 'Rk'`, `jamoQuery('dlTdj') === 'dlTdj'`, `jamoQuery('Q') === 'Q'`.
  - `jamoQuery('Flash') === null` 유지(`F` 미포함), `jamoQuery('한 a') === null` 유지.
- `chosungQuery`: ASCII `A-Z` 는 `CHOSUNG_KEY_SET`(=`INITIAL_KEYS` 집합)에 있으면 통과, 아니면 `null`.
  - `chosungQuery('R') === 'R'` 로 바뀐다(ㄲ 초성). `chosungQuery('A') === null` 유지.
- `findJamoHits`/`findChosungHits` 본체는 수정하지 않는다(키 문자열 비교는 대소문자를 그대로 쓰므로 이미 동작).

## 3. `src/extension.ts`

### 3.1 Controller 상태 (세션과 별개로 유지)

```ts
private compositionActive = false;   // compositionStart 받음
private composing = false;           // 조합 안에서 한글 텍스트가 들어옴
private compositionBase = '';        // 조합 시작 전 query
private compositionTail = '';        // 조합 중인 원문(한글)
private pendingCompositionKey: string | null = null; // 단독 자모 라벨 후보 보류
```

`resetComposition()`: 위 5개를 초기값으로 되돌린다.

`resetComposition()` 호출 위치는 v0.5.1(조합 상태 머신이 있던 코드)과 같은 지점 전부다: `dispose()`, `beginSession()`, jump/세션 종료 경로(`this.phase = 'off'; this.flash = null`), escape/cancel 경로. 참조 구현: `git show 077ae27^:src/extension.ts` 의 `resetComposition`/`commitComposition` 호출부.

### 3.2 `handleType(args)`

```
phase !== 'flash' → 기존처럼 default:type 전달 (변경 없음).
text = args?.text ?? ''; text === '' → return undefined.

if (composing):
    if (isHangulText(text)):
        compositionTail += text
        applyCompositionTail()
    else:
        // 한글이 아닌 입력은 IME 조합을 커밋하고 일반 flash 입력으로 처리 (기존 latin label 동작)
        commitComposition()
        keys = hangulToKeys(text)
        if keys.length > 0: await handleFlashText(keys)
    return undefined

if (compositionActive):            // 아직 한글이 안 온 compositionStart
    if (isHangulText(text)):
        beginComposition(text)
        return undefined
    resetComposition()             // 스푸리어스 compositionStart (VS Code/CDP 가 라틴 타이핑에도 보냄)

keys = hangulToKeys(text)
if keys.length === 0: return undefined
await handleFlashText(keys)
return undefined
```

- 일반(비조합) 입력에서 `keys.length === 1` 이면 `handleFlashText` → `handleTextInput` 의 기존 단일 문자 로직(라벨 → Shift+라벨 → 검색어 추가)을 그대로 탄다.
- `keys.length > 1` 이면 `handleTextInput` 은 `text.length === 1` 검사를 건너뛰어 검색어에 통째로 붙는다(기존 코드 그대로). **변환 결과를 문자 단위로 쪼개 `handleFlashText` 를 여러 번 부르지 마라.**

### 3.3 `beginComposition(text)`

```
session = this.flash; 없으면 return
composing = true
pendingCompositionKey = null
compositionTail = text
applyCompositionTail()
```

### 3.4 `applyCompositionTail()`

```
session = this.flash; 없으면 return
keys = hangulToKeys(compositionTail)
if keys.length === 1 and findLabel(session, keys) !== undefined:
    // 단독 자모가 현재 라벨과 겹친다: 라벨 선택일 수 있으므로 보류한다.
    pendingCompositionKey = keys
    if session.query !== compositionBase:
        session.query = compositionBase
        recompute()
    return
pendingCompositionKey = null
next = compositionBase + keys
if session.query !== next:
    session.query = next
    recompute()
```

### 3.5 `commitComposition()`

```
session = this.flash
if session and composing:
    next = compositionBase + hangulToKeys(compositionTail)
    if session.query !== next:
        session.query = next
        recompute()
resetComposition()
```

### 3.6 `handleCompositionStart()` (async, 기존 시그니처 유지)

```
if phase === 'flash' and this.flash:
    compositionActive = true
    composing = false
    compositionBase = this.flash.query
    compositionTail = ''
    pendingCompositionKey = null
    return undefined
return vscode.commands.executeCommand('default:compositionStart')
```

### 3.7 `handleCompositionEnd()` (async)

```
if phase === 'flash' and this.flash:
    if composing:
        if pendingCompositionKey !== null:
            key = pendingCompositionKey
            resetComposition()
            await handleFlashText(key)     // 라벨이면 점프, 아니면 검색어 추가 — 보류했던 키를 정상 단일 입력으로 처리
            return undefined
        commitComposition()
        return undefined
    resetComposition()                     // 스푸리어스 compositionStart 종료
    return undefined
return vscode.commands.executeCommand('default:compositionEnd')
```

### 3.8 `handleReplacePreviousChar(args)` (async)

```
if phase === 'flash' and this.flash:
    text = args?.text ?? ''
    if composing:
        count = max(0, args?.replaceCharCnt ?? 0)
        remove = min(count, compositionTail.length)
        kept = remove > 0 ? compositionTail.slice(0, -remove) : compositionTail
        compositionTail = kept + text
        applyCompositionTail()
        return undefined
    if compositionActive and isHangulText(text):
        beginComposition(text)
    return undefined
return vscode.commands.executeCommand('default:replacePreviousChar', args ?? { text: '', replaceCharCnt: 0 })
```

- 조합 밖(composing=false, compositionActive=false)의 `replacePreviousChar` 는 기존대로 아무것도 바꾸지 않는다(문서·검색어 무변경).

### 3.9 `backspace()`

```
if phase !== 'flash' or !flash: return
if composing:
    if compositionTail.length > 0:
        compositionTail = Array.from(compositionTail).slice(0, -1).join('')
        applyCompositionTail()
        return
    commitComposition()          // tail 이 비었으면 조합을 끝내고(검색어는 base) 아래 일반 backspace 로
else if compositionActive:
    resetComposition()
... 기존 검색어 backspace 로직 그대로 ...
```

### 3.10 그 외

- `handleFlashText`·`handleTextInput`·각 모드(`symbol`/`scope`/`line`/`word`) 로직은 수정하지 않는다. 변환은 `handleType` 경계에서만 한다.
- `_debugState()`/`shared.ts` 에 새 필드를 추가하지 않는다.
- `stripHangulText` import 를 제거하고 `hangulToKeys` 를 import 한다.

## 4. 행동 사례 표 (테스트가 그대로 인코딩해야 하는 계약)

| # | 문서 | 입력 시퀀스 | 기대 |
| --- | --- | --- | --- |
| 1 | `한글 값 밥` | flash; `type '한'` | phase flash, query `gks`, hit `한` 1개, 문서/선택 불변 |
| 2 | `한글 값 밥` | flash; `type '한글'` | query `gksrmf`, hit `한글` |
| 3 | `한 `×26 | flash; `type '한'` | query `gks`, hit 26개, **점프 없음**(phase flash, selection 불변). 변환이 문자 단위로 라벨 검사를 타면 label `s` 등에 점프해 실패한다 |
| 4 | `한글 값 밥` | flash; `type 'gks'`; `type 'ㅁ'` | `ㅁ`→`a` 단일 키 → 라벨 `a` 점프: phase off, cursor (0,0), 문서 pristine |
| 5 | `한글 값 밥` | flash; `type 'gks'`; `compositionStart`; `type 'ㅁ'` | 보류: phase flash, query `gks` 유지, hit 1개 유지(점프 없음). 이어서 `compositionEnd` → 라벨 `a` 점프: phase off, cursor (0,0) |
| 6 | `한글 값 밥` | flash; `compositionStart`; `type 'ㅎ'`; `replacePreviousChar {text:'하',replaceCharCnt:1}`; `replacePreviousChar {text:'한',replaceCharCnt:1}`; `compositionEnd` | 조합 중 query `g` → `gk` → `gks`, 최종 `gks`, hit `한`, 문서 pristine, 점프 없음 |
| 7 | `한 한 한 글` | flash; `type 'gks'` (hit 3, 라벨 a/s/d); `compositionStart`; `type 'ㅇ'` | `d` 가 라벨 `d` 와 겹치므로 보류: query `gks` 유지, hit 3 유지, 점프 없음. `replacePreviousChar {text:'아',replaceCharCnt:1}` → query `gksdk`, hit 0, phase flash. `compositionEnd` → query `gksdk` 유지 |
| 8 | `한글 값 밥` | flash; `compositionStart`; `type 'ㅎ'` (query `g`); `backspace`; `compositionEnd` | backspace 후 query `''`, phase flash, hit 0. compositionEnd 후에도 query `''` |
| 9 | `한글 값 밥` | flash; `compositionStart`; `type 'ㅎ'`; `replacePreviousChar '하'`; `replacePreviousChar '한'`; **compositionEnd 없이** 그 hit 의 라벨 문자(라틴) 입력 | 라틴 입력이 조합을 커밋한 뒤 라벨 점프: phase off, cursor (0,0). 조합 중 query 는 `gks` |
| 10 | `한글 값 밥` | flash; `type '한g'` | query `gksg` (한글은 키로, `g` 는 그대로) |
| 11 | `까 있어` | flash; `compositionStart`; `type 'ㄲ'`; `replacePreviousChar {text:'까',replaceCharCnt:1}`; `compositionEnd` | 조합 중 query `R` → `Rk`, 최종 `Rk`, hit `까` 1개. 별도의 새 flash 에서 `type 'dlTdj'` → hit `있어` 1개(대문자 두벌식 키 매치). 두 경우 모두 점프 없음 |
| 12 | `한글 값 밥` | symbolFlash; `type '한'` | query `gks`(심볼 이름 필터), phase flash 유지, 문서 pristine |
| 13 | `flash one\nflash two\n` | flash; `compositionStart`; `type 'fla'` … (기존 스푸리어스 테스트) | **기존 테스트 그대로 통과** (스푸리어스 compositionStart 가 라틴 타이핑을 막지 않음) |
| 14 | `한글 값 밥` | flash; `type 'fl'`; `replacePreviousChar {text:'ZZZ',replaceCharCnt:1}` | **기존 테스트 그대로 통과**: 조합 밖 replacePreviousChar 는 query/문서 무변경 |

주의: 기존 테스트 중 `typeText(editor, '한글')` 처럼 한글을 한 번에 넣는 호출은 이제 비조합·다중 키 변환 경로(`gksrmf` 통째 추가)를 탄다. 조합 경로는 반드시 `exec('compositionStart')` / `exec('replacePreviousChar', …)` / `exec('compositionEnd')` 로 구동한다.

## 5. 파일 소유권 / 병렬 작업 분할

| 작업 | 소유 파일 (이 목록 밖 편집 금지) |
| --- | --- |
| **impl** | `src/core/hangul.ts`, `src/extension.ts`, `tests/unit/hangul.test.ts`, `VERIFY-hangul-impl.md` |
| **tests** | `tests/integration/suite/feature.test.ts`, `tests/integration/suite/matrixHelpers.ts`, `tests/ui/run.mjs`, `VERIFY-hangul-tests.md` |
| **docs** | `README.md`, `package.json`, `CHANGELOG.md`, `VERIFY-hangul-docs.md` |
| Hermes(통합 후) | `docs/*.png` 미러, README 테스트 개수, 최종 커밋 |

세 작업은 각자 별도 git worktree 에서 병렬로 돈다. 서로의 파일을 고치지 않는다. 커밋하지 않는다(수정 + VERIFY 파일만 남긴다).

### 5.1 impl 작업 상세

- §2, §3 을 구현한다.
- `tests/unit/hangul.test.ts`: `hangulToKeys` 단위 테스트(§2.1 표 값 전부 + 빈 문자열 + 비-Hangul 통과), 대문자 키 `jamoQuery('Rk')/('dlTdj')/('Q')`, `chosungQuery('R') === 'R'`·`'A'` null, `jamoQuery('Flash')` null 유지, `stripHangulText` 테스트 삭제.
- 수용 기준(모두 이 worktree 에서 실행, 출력을 `VERIFY-hangul-impl.md` 에 그대로 붙임):
  - `npm run typecheck` exit 0
  - `npm run build` exit 0
  - `npm run test:unit` exit 0
  - `npm run test:integration` (약 6~7분, background 로 띄우고 대기): 실패는 **정확히 이 4개**여야 한다 —
    `feature > Hangul input is ignored in flash mode; dubeolsik keys still search it`,
    `feature > korean IME composition events are ignored while flash is active`,
    `feature > backspace after ignored IME composition stays alive with an empty query`,
    `feature > latin input works after ignored korean composition without compositionEnd`.
    이 4개는 tests 작업이 새 계약으로 다시 쓴다(이 worktree 의 옛 테스트는 실패가 정상). 다른 실패가 1개라도 있으면 구현 버그이므로 고친다.

### 5.2 tests 작업 상세

- `tests/integration/suite/feature.test.ts`:
  - 옛 계약 4개 테스트(`'Hangul input is ignored in flash mode; dubeolsik keys still search it'`, `'korean IME composition events are ignored while flash is active'`, `'backspace after ignored IME composition stays alive with an empty query'`, `'latin input works after ignored korean composition without compositionEnd'`)를 §4 의 새 계약으로 다시 쓰거나 대체한다.
  - §4 표의 1~12 를 모두 커버하는 테스트를 추가한다(13·14 는 기존 테스트를 건드리지 않고 그대로 통과시킨다).
  - 각 테스트는 기존 스타일(openScratch + exec('type'…)/exec('compositionStart')/exec('replacePreviousChar',…)/exec('compositionEnd')/typeText/debugState/assertScratchPristine)을 따른다. `_debugState()` 의 새 필드는 없다.
  - 문서 무편집(pristine) assertion 을 모든 한글 입력 테스트에 넣는다.
- `tests/integration/suite/matrixHelpers.ts`: 87행 부근 "flash ignores Hangul input" 주석을 새 계약에 맞게 고친다(동작·shape 데이터는 그대로).
- `tests/ui/run.mjs`:
  - 첫 시나리오(02 → 03): `page.keyboard.press('a')` 대신 `await page.keyboard.insertText('ㅁ')` 로 라벨 `a` 점프를 만든다(ㅁ→a 실 UI 증거). 주석 갱신.
  - 한글 증거 블록: flash 진입 → `insertText('한글')` → 상태 표시줄이 `gksrmf` 를 포함하고 `한글` 을 포함하지 않아야 함 → 스크린샷 `04-korean-input.png`(기존 `04-korean-ignored.png` 대체) → `Escape` → `Alt+F` → `type('gks')` → 상태 표시줄 `gks` → 스크린샷 `05-korean-jamo.png` → `Escape`.
  - `docs/*.png` 미러는 건드리지 않는다(Hermes 가 UI 재실행 후 갱신).
- 수용 기준(출력을 `VERIFY-hangul-tests.md` 에 붙임):
  - `npm run typecheck` exit 0
  - `node --check tests/ui/run.mjs` exit 0
  - `npm run test:integration` (옛 구현 그대로인 worktree 이므로 RED 가 정상): **실패 테스트 집합이 이 작업에서 새로 쓰거나 고친 테스트 집합과 정확히 같아야** 하고, 손대지 않은 테스트는 모두 통과해야 한다. 실패 메시지가 새 동작과 옛 동작의 차이(query `''` vs `gks` 등)인지 테스트마다 확인해 기록한다.

### 5.3 docs 작업 상세

- `README.md`:
  - 첫 요약 목록의 "한글 검색" 줄: 한글을 직접 입력하면 두벌식 영문 키열로 변환된다(`한`→`gks`, `ㅁ`→`a` 라벨 선택). "flash 중 한글 입력(IME 조합 포함)은 무시됩니다" 문구 삭제.
  - "한글 자모 검색 (두벌식)" 절의 무시 문구 삭제, 새 동작 설명 추가: IME 조합 중에는 검색어만 `base + 키열` 로 갱신되고 라벨 점프가 일어나지 않으며, 라벨과 겹치는 첫 자모는 음절로 자라면 검색어로 이어진다; 단독 호환 자모(`ㅁ`)는 라벨 선택으로 소비된다.
  - "한글 초성 검색" 절: 대문자 두벌식 키도 매치(`까`→`Rk`, `있어`→`dlTdj`) 언급.
  - 설정 표 `koreanJamo` 설명: "플래시 중 한글 입력은 무시" 삭제, 한글 입력이 두벌식 키열로 변환된다는 설명으로 교체.
  - 테스트 절의 아티팩트 목록 문구 "한글 무시·자모 검색" → "한글 입력 변환·자모 검색".
  - **숫자(테스트 개수 599/641/90 등)·버전(0.5.2)·설치 파일명은 건드리지 않는다**(Hermes 가 최종 통합에서 실제 값으로 갱신).
- `package.json`: `lazyvimFlash.koreanJamo` 의 `description` 문자열만 새 계약에 맞게 고친다. version·scripts·그 밖의 필드는 절대 건드리지 않는다. `koreanChosung` 설명이 stale 이면 함께 정리.
- `CHANGELOG.md`: `# Changelog` 바로 아래에 `## Unreleased` 절을 추가하고 `### 변경` 아래 새 계약을 bullet 로 적는다(기존 0.5.2 절은 그대로).
- 수용 기준(출력을 `VERIFY-hangul-docs.md` 에 붙임):
  - `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"` exit 0
  - `npm run typecheck` exit 0
  - `grep -n "한글 입력.*무시\|입력(IME.*무시\|입력.*무시됩니다\|한글 무시" README.md package.json` 결과가 0줄
    (README 15행 "대소문자 무시", package.json smartCase 설명 "아니면 무시합니다" 는 정상 문구이므로 건드리지 않는다. 전체 `grep 무시` 를 0으로 만드는 게이트가 아니다.)
  - `git diff --stat` 로 version/scripts/그 밖의 파일이 안 바뀐 것을 확인.

## 6. 통합 후 Hermes 검증 (참고)

1. 세 worktree 브랜치를 통합 브랜치에 머지 → `npm run typecheck`, `npm run build`, `npm run test:unit`.
2. `npm run test:integration` 전부 통과(2회 이상 연속) 확인.
3. `npm run test:ui` → 10장(또는 갱신된 장수) 스크린샷 확인, `tests/ui/artifacts/04-korean-input.png` 를 `docs/` 에 미러하고 `docs/04-korean-ignored.png` 삭제.
4. README 테스트 개수를 실제 값으로 갱신.
5. 신선한 omp read-only 판정 → 지적 수정 → PASS 후 커밋.
