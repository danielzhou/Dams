import { memo } from "react";

// 固定种子的水面碎光和山脊，输入时无需重画。
export const Landscape = memo(function Landscape() {
  let seed = 37;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  const ridge = (points: number[], noise: number) => {
    let path = "M0 820";
    for (let x = 0; x < 1440; x += 2) {
      const pos = (x / 1440) * (points.length - 1),
        i = Math.floor(pos);
      const y =
        points[i] +
        (points[i + 1] - points[i]) * (pos - i) +
        noise *
          (Math.sin(x * 0.045) + 0.6 * Math.sin(x * 0.12) + random() - 0.5);
      path += "L" + x + " " + y.toFixed(1);
    }
    return path + " L1440 " + points[points.length - 1] + "V820Z";
  };
  return (
    <svg
      className="landscape"
      aria-hidden="true"
      viewBox="0 0 1440 900"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#e2f1f2" />
          <stop offset=".36" stopColor="#fbfaf2" />
          <stop offset=".75" stopColor="#ffefd7" />
        </linearGradient>
        <radialGradient id="haze">
          <stop stopColor="#fffefa" />
          <stop offset="1" stopColor="#fffefa" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lake" x2="0" y2="1">
          <stop stopColor="#e8f3e5" />
          <stop offset="1" stopColor="#77b9b6" />
        </linearGradient>
        <linearGradient id="forest" x2=".1" y2="1">
          <stop stopColor="#438e80" />
          <stop offset="1" stopColor="#81b5a3" />
        </linearGradient>
        <filter id="paper">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".64"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <path d="M0 0H1440V900H0Z" fill="url(#sky)" />
      <ellipse cx="740" cy="350" rx="660" ry="490" fill="url(#haze)" />
      <circle cx="1167" cy="509" r="55" fill="#ffddaa" opacity=".74" />
      <path
        d={ridge(
          [
            493, 540, 561, 598, 590, 631, 620, 613, 639, 604, 590, 548, 521,
            482,
          ],
          4,
        )}
        fill="#d7e5d5"
      />
      <path
        d={ridge(
          [
            467, 521, 570, 577, 614, 650, 668, 650, 636, 607, 625, 572, 538,
            530, 475,
          ],
          3,
        )}
        fill="#b2d2c5"
      />
      <path
        d={ridge(
          [
            561, 577, 613, 637, 632, 664, 692, 675, 653, 672, 646, 590, 604,
            558, 536,
          ],
          2.8,
        )}
        fill="#8dbeb1"
      />
      <path
        d={ridge(
          [
            526, 585, 622, 676, 673, 694, 710, 726, 698, 693, 678, 628, 607,
            596,
          ],
          3,
        )}
        fill="url(#forest)"
      />
      <path d="M0 708H1440V900H0Z" fill="url(#lake)" />
      {Array.from({ length: 370 }, (_, i) => {
        const y = random() ** 2 * 187,
          x = random() * 1440;
        return (
          <rect
            key={i}
            x={x}
            y={709 + y}
            width={random() * (20 + y / 5) + 3}
            height={random() * 1.7 + 0.3}
            rx="1"
            fill={i % 4 ? "#fffbdf" : "#15746a"}
            opacity={random() * 0.37}
          />
        );
      })}
      <path d="M0 605Q90 637 165 681T445 742L30 754H0Z" fill="#337b73" />
      <path d="M1440 642Q1350 648 1270 694T1096 736L1440 743Z" fill="#418777" />
      <path d="M0 711Q90 714 167 756L350 790L0 804Z" fill="#236859" />
      <path
        d="M1440 715L1374 733L1235 763L1130 787L1048 809L1440 831Z"
        fill="#246358"
      />
      {Array.from({ length: 180 }, (_, i) => {
        const x = random() ** 1.7 * 233,
          y = i % 2 ? 757 + x * 0.22 : 738 + x * 0.2,
          h = (1 - x / 300) * (random() * 84 + 6);
        return (
          <path
            key={i}
            transform={
              "translate(" +
              (i % 2 ? 1440 - x : x) +
              " " +
              y +
              ") scale(" +
              h / 60 +
              ")"
            }
            d="M0 -60L5 -39H3L9 -24H6L13 -7H2V6H-2V-7H-13L-6 -24H-9L-3 -39H-5Z"
            fill={i % 2 ? "#246358" : "#236859"}
          />
        );
      })}
      <g stroke="#346a61" fill="none" strokeWidth="2.2" strokeLinecap="round">
        <path d="M210 362q10 -2 18 7q4 -10 15 -12M261 338q7 0 12 5q5 -7 11 -7M188 330q5 0 9 4q3 -5 9 -6" />
      </g>
      <path d="M0 0H1440V900H0Z" opacity=".075" filter="url(#paper)" />
    </svg>
  );
});
export function Mark() {
  return (
    <svg
      viewBox="0 0 36 36"
      width="34"
      height="34"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M4 3h11a15 15 0 0 1 15 13c-8-4-12 6-18 4-3-1-6-1-8 0z" />
      <path d="M4 23c7-5 11 5 19-3 3-3 6-2 8-1-.5 9-8 14-16 14H4z" />
    </svg>
  );
}
