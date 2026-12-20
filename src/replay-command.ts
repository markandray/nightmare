export function replayCommand(scenario: unknown, seed: unknown): string | undefined {
  if (
    (scenario === "duplicate" || scenario === "stock" || scenario === "recovery") &&
    typeof seed === "number" &&
    Number.isInteger(seed) &&
    seed >= 0 &&
    seed <= 0xffffffff
  ) {
    return `npm run investigate -- ${scenario} ${seed} 0`;
  }
  return undefined;
}

export const replayAdvice = "Start a fresh Omega run on the current checkout with zero repair requests. The historical outcome remains unchanged. Inspect runner logs if the control fails again.";
