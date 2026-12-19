/**
 * Territory.tsx — 세력 영향권.
 *
 * 거점 76개를 기호만으로 보면 누가 어디까지 뻗어 있는지 읽히지 않는다.
 * 거점마다 원을 두고 번지게 한 뒤 해안선으로 잘라 낸다.
 *
 * **왜 흐린 얼룩에서 테두리 있는 영역으로 바꿨나.**
 * 번지기만 해 두었더니 「어느 쪽이 더 짙은가」는 보여도 **전선이 어디인가**는
 * 안 보였다. 두 나라가 맞닿는 자리가 그러데이션으로 섞여, 국경이 선이 아니라
 * 띠가 됐다. 그래서 번진 알파를 **문턱값으로 잘라** 가장자리를 세우고, 그 바깥에
 * 한 겹 테두리를 두른다. 영역의 모양(세력이 어디까지 뻗었나)은 그대로 두고
 * 경계만 또렷해진다.
 *
 * 세력마다 따로 거른다. 한 그룹에 모아 번지면 맞닿은 적국의 색이 서로 섞여
 * 문턱값을 먹였을 때 경계가 탁해진다.
 *
 * 소유권이 바뀔 때만 다시 그린다. 번지기는 비싸므로 매 프레임 돌면 안 된다.
 */

import { memo, useId } from 'react';
import { CASTLES, MAP, factionColor } from '../../core/data';
import type { FactionId, GameState } from '../../core/types';

/**
 * 등급이 높을수록 넓게 물든다.
 * 이것은 장식이 아니라 "어디까지가 누구 땅인가"를 말하는 정보다 (문서 §0 원칙 ③).
 */
const RADIUS: Record<string, number> = { capital: 125, major: 96, port: 78, fort: 76 };

/** 번지는 정도. 이 값이 영역의 둥글기를 정한다. */
const SPREAD = 26;

/*
 * 문턱값 — 번진 알파 a 를 `MUL·a - SUB` 로 늘려 1 을 넘기면 불투명, 0 아래면 투명.
 * 채움은 a ≈ 0.42 에서, 테두리는 a ≈ 0.395 에서 선다. 그 사이의 얇은 띠가 테두리다.
 * 두 값을 벌리면 띠가 굵어지는데, **거점이 드문 북방처럼 번짐의 기울기가 완만한
 * 곳에서 유난히 넓게 퍼진다** — 실측에서 요동~북옥저가 띠로 뒤덮였다. 좁게 둔다.
 * 기울기(MUL)를 키울수록 가장자리가 더 칼같아진다 — 26 이면 안티앨리어싱 한두 픽셀만 남는다.
 */
const EDGE_MUL = 26;
const FILL_SUB = 10;
const RIM_SUB = 9.3;

/**
 * 가장자리를 손으로 그린 것처럼 흔든다.
 *
 * 문턱값으로 자르고 나니 **원을 합친 자국**이 드러났다 — 번짐이 가리고 있던
 * 완벽한 호(弧)가 그대로 보여, 국경이 붓이 아니라 컴퍼스로 그린 것처럼 됐다.
 * 난류로 조금 밀어 주면 같은 영역이 먹선으로 친 윤곽이 된다 (문서 §0 — 사실적
 * 렌더링이 아니라 먹선과 기호로 기록된 지도다).
 *
 * 씨앗을 고정해 두므로 채움과 테두리가 같은 모양으로 흔들려 서로 어긋나지 않는다.
 */
const WOBBLE_SCALE = 16;
const wobble = (input: string) => (
  <>
    <feTurbulence
      type="fractalNoise"
      baseFrequency="0.012"
      numOctaves={2}
      seed={7}
      result="noise"
    />
    <feDisplacementMap
      in={input}
      in2="noise"
      scale={WOBBLE_SCALE}
      xChannelSelector="R"
      yChannelSelector="G"
    />
  </>
);

const alphaRow = (mul: number, sub: number) =>
  `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${mul} ${-sub}`;

/** `ownerKey` 는 memo 가 볼 값이다 — Routes.tsx 의 주석 참조. */
export const Territory = memo(function Territory({
  state,
}: {
  state: GameState;
  ownerKey: string;
}) {
  const uid = useId().replace(/:/g, '');
  const clipId = `mapLand-${uid}`;
  const fillId = `terrFill-${uid}`;
  const rimId = `terrRim-${uid}`;

  // 세력별로 묶는다. 한 통에 넣고 번지면 국경에서 색이 섞인다.
  const byOwner = new Map<FactionId, typeof CASTLES>();
  for (const def of CASTLES) {
    const owner = state.castles[def.id]?.owner;
    if (!owner) continue;
    const list = byOwner.get(owner) ?? [];
    list.push(def);
    byOwner.set(owner, list);
  }

  const circles = (list: typeof CASTLES, color: string) =>
    list.map((def) => (
      <circle
        key={def.id}
        cx={def.position.x}
        cy={def.position.y}
        r={RADIUS[def.type] ?? 80}
        fill={color}
      />
    ));

  return (
    <>
      <defs>
        <clipPath id={clipId}>
          <path d={MAP.land} />
          <path d={MAP.islets} />
        </clipPath>
        {/*
          거르는 범위를 넉넉히 잡는다. 기본값(-10%/+20%)으로는 번진 가장자리가
          잘려 영역 끝이 네모나게 끊긴다.
        */}
        <filter id={fillId} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation={SPREAD} result="b" />
          <feColorMatrix in="b" type="matrix" values={alphaRow(EDGE_MUL, FILL_SUB)} result="solid" />
          {wobble('solid')}
        </filter>
        <filter id={rimId} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation={SPREAD} result="b" />
          <feColorMatrix in="b" type="matrix" values={alphaRow(EDGE_MUL, FILL_SUB)} result="inner" />
          <feColorMatrix in="b" type="matrix" values={alphaRow(EDGE_MUL, RIM_SUB)} result="outer" />
          {/* 바깥에서 안쪽을 빼면 가장자리를 두르는 띠만 남는다 */}
          <feComposite in="outer" in2="inner" operator="out" result="band" />
          {wobble('band')}
        </filter>
      </defs>
      <g clipPath={`url(#${clipId})`} pointerEvents="none">
        {[...byOwner].map(([owner, list]) => {
          const color = factionColor(owner);
          return (
            <g key={owner}>
              {/* 채움은 옅게 — 지(紙) 위에서 진하면 얼룩처럼 보인다 */}
              <g filter={`url(#${fillId})`} opacity={0.16}>
                {circles(list, color)}
              </g>
              {/* 테두리는 진하게. 전선을 읽는 것은 이 선이다 */}
              <g filter={`url(#${rimId})`} opacity={0.72}>
                {circles(list, color)}
              </g>
            </g>
          );
        })}
      </g>
    </>
  );
});
