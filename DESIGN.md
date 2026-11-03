---
# gstack: design-md-format=spec
name: 어딧 (Eodit)
description: 행사장 공간 전체를 3D로 직접 탐색하며 혼잡을 읽는 B2B 인터랙티브 공간 분석 툴
colors:
  primary: "#E8562A"       # 서베이어스 오렌지 — 주요 액션, 선택, 포커스
  on-primary: "#FFFFFF"
  canvas: "#0D0D0B"        # 3D 뷰포트 배경 — 거의 검정에 가까운 웜 블랙
  canvas-grid: "#1E1E1A"   # 캔버스 내 그리드/가이드라인
  surface: "#F5F4F1"       # UI 패널 배경 — 3D 캔버스 위 오버레이
  surface-dark: "#181815"  # 다크 패널 (캔버스 위 통계 카드)
  text: "#1D1B18"          # 라이트 패널 위 텍스트
  text-on-canvas: "#E8E6E1" # 캔버스 위 오버레이 텍스트
  text-muted: "#6B6560"
  accent: "#B8431D"        # 선택/강조 상태 전용
  glow-primary: "rgba(232,86,42,0.35)" # 3D 씬 내 오렌지 글로우 (혼잡 핫스팟, 선택된 부스)
  success: "#2F6B4F"
  warning: "#B8841A"
  error: "#C62E2E"
typography:
  display:
    fontFamily: Cabinet Grotesk
    fontWeight: 700
    fontSize: clamp(1.5rem, 1.1rem + 1.5vw, 2.25rem)
    letterSpacing: -0.01em
  body:
    fontFamily: General Sans
    fontSize: 1rem
    lineHeight: 1.5
  label:
    fontFamily: General Sans
    fontSize: 0.75rem
    letterSpacing: 0.04em
  mono:
    fontFamily: JetBrains Mono
    fontFeature: tnum
rounded:
  sm: 2px
  md: 4px
  lg: 8px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
  button-primary-hover:
    backgroundColor: "#C8491F"
  button-ghost-on-canvas:
    backgroundColor: "rgba(255,255,255,0.08)"
    textColor: "{colors.text-on-canvas}"
    border: "1px solid rgba(255,255,255,0.12)"
    rounded: "{rounded.sm}"
  input:
    borderColor: "{colors.text-muted}"
    rounded: "{rounded.sm}"
  card:
    backgroundColor: "#FFFFFF"
    rounded: "{rounded.lg}"
  card-on-canvas:
    backgroundColor: "{colors.surface-dark}"
    border: "1px solid rgba(255,255,255,0.08)"
    rounded: "{rounded.lg}"
  nav-link:
    textColor: "{colors.text}"
  badge:
    rounded: "{rounded.full}"
  canvas-tooltip:
    backgroundColor: "rgba(13,13,11,0.88)"
    border: "1px solid rgba(232,86,42,0.4)"
    textColor: "{colors.text-on-canvas}"
    rounded: "{rounded.md}"
---

# 어딧 (Eodit)

## Overview

**Creative North Star:** "공간을 직접 걸어다니며 데이터를 읽는다" — 차트나 표 대신, 행사장 전체를 3D로 띄우고 부스를 클릭하고 카메라를 돌려서 혼잡을 체감하는 인터랙티브 공간 분석.

**Product context:** 행사 주최사에게 파는 B2B PoC. 배치도 업로드 → 가상 방문객 혼잡 시뮬레이션 → 배치안 A/B 비교, 그리고 폰 영상으로 실제 공간을 스캔해 3D mesh로 재구성하는 기능. 사용자는 주최사 내부 담당자 — "이걸 고객사 앞에서 열면 설득된다"는 시각적 임팩트가 영업에 직결.

**Mode per surface:**
- layout/simrun/compare — **3D Interactive**: Three.js 캔버스가 주 화면, UI 패널은 캔버스 위 오버레이. 드래그로 뷰 회전, 스크롤로 줌, 부스 클릭으로 상세 툴팁.
- venue/upload — **Form**: 캔버스 없음. 라이트 배경에 폼·테이블 중심. 입력 완료 후 즉시 3D 뷰로 전환.
- scan_view (3D 스캔 뷰어) — **Cinematic**: 스크롤에 반응하는 카메라 궤도. 3D mesh가 뷰포트를 완전히 지배.

**Key characteristics:**
- 3D 캔버스(`canvas: #0D0D0B`)가 기본 배경 — 라이트 UI는 캔버스 위 반투명 패널로 얹힌다
- 모든 숫자(혼잡 %, 방문자 수, 좌표, 체류시간)는 JetBrains Mono — "이건 실측된 값이다"
- 혼잡 핫스팟은 오렌지 글로우(`glow-primary`)로 3D 씬 안에서 직접 빛난다
- 액션 1개만 선명한 오렌지 — 캔버스 위 나머지 컨트롤은 ghost 버튼으로 조용히

## Colors

**Strategy:** 캔버스가 지배하는 다크 베이스 위에 오렌지 하나만 신호를 보낸다. `glow-primary`는 Three.js 씬 내부에서만 쓴다(PointLight, emissive material) — CSS UI에는 글로우를 쓰지 않는다.

**Light or dark:** 3D 캔버스 면은 항상 다크(`canvas`). UI 패널은 두 종류:
- 라이트 패널(`surface`): upload·venue·폼 페이지, 캔버스 위 수치 요약 카드
- 다크 패널(`surface-dark`): 캔버스와 경계가 없는 인라인 오버레이 (툴바, 컨텍스트 메뉴)

`text-on-canvas`(`#E8E6E1`)는 캔버스 위에서만 쓴다. 라이트 패널 위에는 `text`(`#1D1B18`).

## Typography

Cabinet Grotesk는 3D 씬 바깥 헤딩과 통계 숫자 레이블에만 쓴다. General Sans는 패널 본문/버튼/폼. JetBrains Mono는 3D 씬 위 Canvas Tooltip과 수치 데이터 전체 — 공간 좌표, 혼잡 %, 방문자 수, 체류시간은 전부 tabular-nums 모노.

**로딩:**
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=cabinet-grotesk@500,700&f[]=general-sans@400,500,600&display=swap">
```

**역할 경계:** `h1`/`h2`/`h3`, 통계 큰 숫자(`.stat .num`) → Cabinet Grotesk. 본문/버튼/입력/레이블 → General Sans. 3D 씬 내 툴팁·수치·좌표·뱃지 숫자 → JetBrains Mono.

## Layout

- **3D Interactive 페이지** (layout/simrun/compare): 뷰포트 풀블리드 캔버스. 상단 얇은 nav 오버레이(높이 48px, `surface-dark` 반투명), 우측 사이드 패널(너비 320px, `surface` 라이트)로 수치 요약. 캔버스는 `width: calc(100vw - 320px)`. 모바일에서는 사이드 패널이 하단 드로어로 전환.
- **Form 페이지** (venue/upload): 라이트 배경, `max-width: 640px` 중앙 정렬. 폼 완료 → 해당 layout의 3D 뷰로 redirect.
- **Cinematic 페이지** (scan_view): 완전 풀블리드. nav는 1px 오렌지 선만 남기고 사라짐. 스크롤이 카메라를 움직임.

## Elevation & Depth

3D 씬 안에서 깊이는 Three.js 조명과 재질로 표현한다 — CSS 그림자로 3D 느낌을 내지 않는다. UI 패널의 그림자는 두 단만: `0 1px 2px rgba(0,0,0,.2)`, `0 4px 16px rgba(0,0,0,.35)`. 캔버스 위 패널 경계는 `1px solid rgba(255,255,255,0.08)` — 선명한 선보다 은은한 분리.

## Shapes

`sm(2px)`는 버튼/입력, `md(4px)`는 패널 내 카드/그룹, `lg(8px)`는 사이드 패널 섹션, `full(9999px)`는 상태 배지만. 3D 씬 위 Canvas Tooltip은 `md(4px)`.

## Components

- **button-primary**: `primary` 배경, 흰 글자, `rounded.sm`, hover `#C8491F`, focus-visible 2px 오렌지 아웃라인.
- **button-ghost-on-canvas**: 캔버스 위 컨트롤(뷰 리셋, 레이어 토글 등). 반투명 흰 배경, `text-on-canvas`. hover는 배경 opacity 올림.
- **input**: `text-muted` 보더, focus 시 `primary` 보더.
- **badge**(pending/running/done/failed): `full` radius, semantic color 10% 틴트 배경.
- **canvas-tooltip**: 부스 클릭·호버 시 3D 씬 위에 나타나는 수치 카드. 이름(General Sans), 혼잡 점수·체류시간·방문 비율(JetBrains Mono). 다크 배경 + 오렌지 보더.
- **layout-3d-viewer**: Three.js 씬 컨트롤러. 부스 BoxGeometry(MeshStandardMaterial), 혼잡도 → emissive 오렌지 강도 매핑, 바닥 히트맵 텍스처(ShaderMaterial), OrbitControls. 선택된 부스는 emissive + glow-primary PointLight.
- **compare-split-viewer**: 캔버스를 좌/우 50%로 분할한 두 개의 layout-3d-viewer. 중앙 드래그 핸들로 비율 조정 가능.
- **scan-scroll-rig**: scroll progress(0~1)를 camera orbit으로 매핑. 구간: 0~0.3 조감 → 0.3~0.7 줌인 디테일 → 0.7~1.0 측면 + 통계 오버레이 등장.
- **heatmap-volume**: simrun 결과의 cell density를 바닥 평면에 ShaderMaterial로 렌더. 저밀도(투명) → 고밀도(오렌지 불투명). 캔버스 위 색상 범례(gradient bar).

## Do's and Don'ts

- Do: 3D 씬 내 깊이와 강조는 Three.js 조명·재질로만 — CSS 그림자로 3D처럼 보이게 하지 않는다.
- Do: 모든 수치 데이터는 JetBrains Mono + tabular-nums.
- Do: 캔버스 위 UI는 ghost 버튼 + 반투명 패널만 — 흰 박스로 캔버스를 가리지 않는다.
- Do: 부스 선택 상태는 emissive + `glow-primary` PointLight로만 표현한다.
- Don't: CSS에 `glow-primary`(box-shadow glow)를 쓰지 않는다 — 글로우는 Three.js 씬 전용.
- Don't: Form 페이지(upload/venue)에 캔버스를 넣지 않는다 — 입력에 집중해야 하는 화면.
- Don't: `lg(8px)`를 넘는 border-radius를 쓰지 않는다.
- Don't: `primary` 외 두 번째 브랜드 컬러를 만들지 않는다.

## Motion

- **Approach:** 3D 씬 안의 인터랙션은 Three.js TWEEN / lerp로. UI 패널 전환은 CSS transition.
- **Easing:** enter(ease-out) exit(ease-in) 3D camera(cubic-bezier(.25,.46,.45,.94))
- **Duration:** micro(50-100ms) short(150-250ms) medium(250-400ms) long(400-700ms) camera-orbit(600-900ms)
- **Camera interactions:**
  - 부스 클릭 → 카메라가 해당 부스로 부드럽게 이동 + 포커스(600ms cubic)
  - 뷰 리셋 → 전체 조감 위치로 복귀(400ms)
  - 비교 뷰 전환 → 두 캔버스가 가로로 슬라이드 인(300ms ease-out)
- **scan-scroll-rig authored moment:** 스크롤이 카메라의 조감 → 줌인 → 측면+오버레이 구간을 연속으로 이어준다. 이 모션이 "실제 내 공간을 스캔했다"는 핵심 체감 장치.

## Decisions Log
| Date | Decision | Rationale |
|------|----------|-----------|
| 2026-10-29 | Initial design system created | /design-consultation 기반, Technical Survey 2D 중심 |
| 2026-10-30 | 전면 3D Interactive UI로 전환 | 프로토타입(Flask+2D 히트맵)에서 배포용(FastAPI+React+Three.js)으로 전환하면서, "표보다 공간을 직접 탐색"하는 3D 인터랙티브 방향으로 디자인 시스템 전면 개정 |
| 2026-11-02 | 관리자/뷰어 로그인 분리 추가 | 매장별 계정(Flask-Login)으로 관리자 액션만 막고, 뷰어는 로그인 없이 계속 공개. nav가 로그인 상태에 따라 분기 — 로그인 전엔 "관리자 로그인" 링크만, 로그인 후엔 업로드·스캔 메뉴 + 매장명 + 로그아웃 노출 |
