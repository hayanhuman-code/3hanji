/**
 * CastleMarkers.tsx — 거점 기호와 지명.
 *
 * 두 가지가 축척(k)에 따라 달라진다. 둘 다 React 가 아니라 useMapView 의
 * onApply 훅에서 DOM 을 직접 만져 처리한다 — 확대하는 동안 76개 노드를
 * 매 프레임 리렌더할 수는 없다.
 *
 *  1. **크기 역보정** — 노드에 scale(1/k) 를 걸어 기호가 화면상 늘 같은 크기로 보인다.
 *     확대는 "땅이 넓어지는 것"이지 "성이 커지는 것"이 아니다.
 *  2. **지명 단계 노출** — 76개 이름을 다 쓰면 남부가 글자로 뒤덮인다.
 *     멀리서는 도성만, 당길수록 대성 → 항구 → 산성 순으로 이름이 드러난다.
 */

import { memo, useEffect, useRef } from 'react';
import { CASTLES, factionColor } from '../../core/data';
import type { GameState } from '../../core/types';
import { fmtTroops } from '../../core/util';
import type { MapViewApi, View } from './useMapView';

interface Props {
  api: MapViewApi;
  state: GameState;
  selected: string | null;
  marchTargets?: Set<string> | null;
}

/** 등급 점수. 높을수록 멀리서도 이름이 보인다. */
const RANK: Record<string, number> = { capital: 3, major: 2, port: 1, fort: 0 };

/** 축척 → 이 점수 이상만 이름을 쓴다 */
function labelTier(k: number): number {
  if (k < 0.42) return 3;
  if (k < 0.68) return 2;
  if (k < 1.0) return 1;
  return 0;
}

/** 병력 수는 이만큼 당겼을 때부터 */
const TROOPS_FROM = 0.8;

/**
 * 거점 기호 — 성(城)의 모양을 한다.
 *
 * 전에는 △○◇□ 였다. 색맹·축소에서도 읽히는 좋은 기호였지만, 76개가 깔린
 * 지도가 **성이 아니라 산점도**로 보였다. 모양이 등급을 말한다는 원칙(문서 §0 ②)은
 * 그대로 두고, 그 모양을 도형에서 성으로 바꾼다 — 등급이 높을수록 구조가 는다.
 *
 *   도성 … 성벽 + 양쪽 망루 + 가운데 문루  (가장 복잡하고 크다)
 *   대성 … 성벽 + 가운데 망루
 *   산성 … 산 위에 얹힌 성벽              (기단이 삼각이라 멀리서도 산성으로 읽힌다)
 *   항구 … 성벽 + 돛                      (유일하게 곡선이 있다)
 *
 * 13~18px 로 줄어 그려지므로 획을 늘리면 그냥 얼룩이 된다. 각 기호의 획은
 * 넷을 넘기지 않았고, 윤곽선은 CSS(.gl)가 먹으로 입힌다.
 */
function glyph(type: string, color: string) {
  switch (type) {
    case 'capital':
      // 도성 — 성벽 위에 망루 셋. 가운데가 문루라 한 단 높다.
      return (
        <>
          <path className="gl" d="M -8.5 7 L -8.5 -2 L 8.5 -2 L 8.5 7 Z" fill={color} />
          <path
            className="gl"
            d="M -8.5 -2 L -8.5 -6 L -4.5 -6 L -4.5 -2 Z M -2.5 -2 L -2.5 -9 L 2.5 -9 L 2.5 -2 Z M 4.5 -2 L 4.5 -6 L 8.5 -6 L 8.5 -2 Z"
            fill={color}
          />
        </>
      );
    case 'fort':
      // 산성 — 삼각 기단 위의 성벽. 기단이 산이다.
      return (
        <>
          <path className="gl" d="M 0 -8 L 8.5 7 L -8.5 7 Z" fill={color} />
          <path className="gl" d="M -4.5 1 L -4.5 -2.5 L 4.5 -2.5 L 4.5 1 Z" fill={color} />
        </>
      );
    case 'port':
      // 항구 — 성벽에 돛 하나. 이 기호에만 곡선이 있다.
      return (
        <>
          <path className="gl" d="M -8 7 L -8 1 L 8 1 L 8 7 Z" fill={color} />
          {/* 돛대와 돛을 따로 둔다 — 한 path 로 묶으면 Z 가 둘을 잇고 윤곽선이 엉킨다 */}
          <path className="gl" d="M -1 1 L -1 -9 L 1 -9 L 1 1 Z" fill={color} />
          <path className="gl" d="M 1 -8 L 7.5 -1 L 1 -1 Z" fill={color} />
        </>
      );
    default:
      // 대성 — 성벽 위에 망루 하나.
      return (
        <>
          <path className="gl" d="M -7 6.5 L -7 -1 L 7 -1 L 7 6.5 Z" fill={color} />
          <path className="gl" d="M -2.5 -1 L -2.5 -7 L 2.5 -7 L 2.5 -1 Z" fill={color} />
        </>
      );
  }
}

/** 지명은 세로쓰기. 한 글자씩 tspan 으로 내린다. */
function verticalLabel(name: string, capital: boolean) {
  const step = capital ? 12.5 : 11;
  return name.split('').map((ch, i) => (
    <tspan key={i} x={14} dy={i ? step : 0}>
      {ch}
    </tspan>
  ));
}

/* ------------------------------------------------------------------ *
 * 지명 겹침
 * ------------------------------------------------------------------ */

/** 지명 한 칸의 화면상 폭(px). 세로쓰기라 좁다. */
const LABEL_W = 22;
/** 글자 한 자의 높이(px). verticalLabel 의 step 과 맞춘다. */
const LABEL_LINE = 11;
/**
 * 글상자에 더하는 여백(px) — 첫 글자의 몸통과 자간이다.
 * 처음에 `len × LABEL_LINE` 만으로 쟀더니 두 글자 지명을 22px 로 보았는데
 * 실측은 31px 이었고, 그 9px 차이로 사비·익산이 서로를 먹고도 통과했다.
 */
const LABEL_PAD = 9;

/**
 * 서로 먹는 지명을 골라낸다. 돌려주는 것은 **숨길** 거점 id.
 *
 * 등급이 높은 것부터 자리를 잡고, 이미 놓인 이름의 글상자와 겹치면 뒤에 온 쪽을
 * 접는다. 도성이 산성에 밀려 사라지는 일이 없도록 순서가 곧 우선순위다.
 *
 * 왜 필요한가: 축척을 당기면 등급 문턱이 내려가 한 번에 76개가 다 켜진다.
 * 남부는 거점이 촘촘해 「목지국·사비·완산」이 서로의 획을 덮었다 — 이름이 있는데
 * 못 읽는 상태라, 없는 것보다 나쁘다.
 *
 * 세로쓰기이므로 가로로는 좁고 세로로는 글자 수만큼 긴 상자로 본다.
 */
function collideLabels(g: SVGGElement, k: number, tier: number): Set<string> {
  type Box = { x: number; y: number; h: number };
  const placed: Box[] = [];
  const hide = new Set<string>();
  const boxH = (n: SVGGElement) => Number(n.dataset.len ?? 2) * LABEL_LINE + LABEL_PAD;

  /*
   * 고른 거점이 맨 앞이다 — 그 이름은 축척과 무관하게 늘 보이므로, 자리를 먼저
   * 잡지 않으면 남이 그 자리에 들어앉아 둘이 겹친다. 그다음은 등급 높은 순이고,
   * 같은 등급이면 DOM 순서(=데이터 순서)를 따라 결정론적이다.
   *
   * 문턱 아래라 이름이 꺼질 거점도 「고름」 상태면 자리를 잡아야 하므로
   * 거르기에서 빼지 않는다.
   */
  const nodes = [...g.querySelectorAll<SVGGElement>('[data-castle-id]')]
    .filter((n) => Number(n.dataset.rank) >= tier || n.classList.contains('forced'))
    .sort((a, b) => {
      const fa = a.classList.contains('forced') ? 1 : 0;
      const fb = b.classList.contains('forced') ? 1 : 0;
      if (fa !== fb) return fb - fa;
      return Number(b.dataset.rank) - Number(a.dataset.rank);
    });

  for (const n of nodes) {
    // 화면 좌표의 **차이**만 쓰므로 평행이동(tx·ty)은 영향이 없다.
    const x = Number(n.dataset.x) * k;
    const y = Number(n.dataset.y) * k;
    const h = boxH(n);
    let clash = false;
    for (const b of placed) {
      /*
       * 세로쓰기는 기호에서 **아래로만** 뻗는다. 그래서 가운데끼리의 거리가 아니라
       * 두 구간 [y, y+h] 가 겹치는지를 본다 — 위아래가 대칭이 아니다.
       */
      const dy = y - b.y;
      if (Math.abs(x - b.x) < LABEL_W && dy < b.h && -dy < h) {
        clash = true;
        break;
      }
    }
    if (clash) hide.add(n.dataset.castleId ?? '');
    else placed.push({ x, y, h });
  }
  return hide;
}

export const CastleMarkers = memo(function CastleMarkers({
  api,
  state,
  selected,
  marchTargets,
}: Props) {
  const groupRef = useRef<SVGGElement | null>(null);
  const { onApply, apply } = api;

  useEffect(() => {
    /*
     * 지난번에 숨길 지명을 고른 축척. 겹침 판정은 **축척에만** 달려 있다 —
     * 지명은 scale(1/k) 안에 있어 화면상 크기가 늘 같고, 거점 사이의 화면 거리는
     * 월드 거리 × k 이므로 미는 것(pan)으로는 겹침이 바뀌지 않는다. 그래서 축척이
     * 그대로면 다시 계산하지 않는다 — 끄는 동안 매 프레임 76² 을 돌 이유가 없다.
     */
    let hiddenAtK = -1;
    let hidden = new Set<string>();

    const handler = (v: View) => {
      const g = groupRef.current;
      if (!g) return;
      const inv = 1 / v.k;
      const tier = labelTier(v.k);
      const showTroops = v.k >= TROOPS_FROM;

      if (v.k !== hiddenAtK) {
        hiddenAtK = v.k;
        hidden = collideLabels(g, v.k, tier);
      }

      for (const node of g.querySelectorAll<SVGGElement>('[data-castle-id]')) {
        node.setAttribute(
          'transform',
          `translate(${node.dataset.x},${node.dataset.y}) scale(${inv})`
        );
        const label = node.querySelector<SVGTextElement>('.lbl');
        if (label) {
          // 고른 거점만 축척과 무관하게 이름을 보여 준다. 출진 후보 50여 개까지
          // 강제하면 화면이 글자로 덮인다 — 후보는 색과 흐림으로 이미 구분된다.
          const forced = node.classList.contains('forced');
          const id = node.dataset.castleId ?? '';
          label.style.display =
            forced || (Number(node.dataset.rank) >= tier && !hidden.has(id)) ? '' : 'none';
        }
        const troops = node.querySelector<SVGTextElement>('.trp');
        if (troops) troops.style.display = showTroops ? '' : 'none';
      }
    };
    onApply.current = handler;
    apply(); // 방금 붙였으니 지금 상태로 한 번 돌린다
    return () => {
      if (onApply.current === handler) onApply.current = null;
    };
  }, [onApply, apply]);

  return (
    <g ref={groupRef}>
      {CASTLES.map((def) => {
        const c = state.castles[def.id];
        if (!c) return null;
        const isSel = selected === def.id;
        const isTarget = marchTargets?.has(def.id) ?? false;
        const dimmed = !!marchTargets && !isTarget;
        const color = factionColor(c.owner);

        return (
          <g
            key={def.id}
            className={[
              'node',
              isSel ? 'sel' : '',
              isTarget ? 'target' : '',
              dimmed ? 'dim' : '',
              isSel ? 'forced' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-castle-id={def.id}
            data-x={def.position.x}
            data-y={def.position.y}
            data-rank={RANK[def.type] ?? 0}
            /* 지명 글자 수 — 겹침 판정이 글상자 높이를 재는 데 쓴다 */
            data-len={def.name.length}
            role="button"
            aria-label={def.name}
          >
            {/* 손가락으로도 짚을 수 있도록 기호보다 넓은 투명 판 */}
            <circle className="hit" cx={0} cy={0} r={13} />
            {glyph(def.type, color)}

            {c.besiegedBy && <circle className="besieged" cx={0} cy={0} r={12} />}

            <text className={`lbl${def.type === 'capital' ? ' cap' : ''}`} y={-2}>
              {verticalLabel(def.name, def.type === 'capital')}
            </text>
            {/* 지명은 오른쪽으로 내려쓰므로 병력은 왼쪽에 붙인다. 겹치지 않게. */}
            <text className="trp" x={-13} y={4} textAnchor="end">
              {c.owner ? fmtTroops(c.troops) : '무주공산'}
            </text>
          </g>
        );
      })}
    </g>
  );
});
