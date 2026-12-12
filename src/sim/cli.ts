import { createSimulation } from "../core/simulation";
import { stepBots } from "../core/bots";
import { stepStage2 } from "../core/stage2";
import { loadScenario } from "../core/scenario";
import { writeFileSync } from "fs";
import { resolve } from "path";

function printUsage() {
  console.log("Использование:");
  console.log("  npm run sim -- <scenario> [ticks] [--seed=N] [--json]");
  console.log("  npm run sim -- prototype-market [ticks] [--seed=N] [--json]");
  console.log("");
  console.log("Сценарии:");
  console.log("  prototype-market  — встроенный прототип рынка";
  console.log("  <путь к .json>    — файл сценария (stage2-bots и др.)");
  console.log("");
  console.log("Опции:");
  console.log("  --seed=N    — сид RNG (по умолчанию 1)");
  console.log("  --json      — вывод состояния в JSON (stdout)");
  console.log("  --help      — эта справка");
}

function parseArgs(argv: string[]) {
  const args = { scenario: "", ticks: 100, seed: 1, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(0);
    }
    if (a.startsWith("--seed=")) {
      args.seed = parseInt(a.slice(7), 10);
      continue;
    }
    if (a === "--json") {
      args.json = true;
      continue;
    }
    if (!args.scenario) {
      args.scenario = a;
      continue;
    }
    if (!isNaN(Number(a))) {
      args.ticks = parseInt(a, 10);
      continue;
    }
    console.error(`Неизвестный аргумент: ${a}`);
    printUsage();
    process.exit(1);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.scenario) {
    console.error("Ошибка: сценарий не указан");
    printUsage();
    process.exit(1);
  }

  let sim;
  if (args.scenario === "prototype-market") {
    sim = createSimulation({ seed: args.seed });
  } else {
    const scenario = loadScenario(args.scenario);
    sim = createSimulation({ seed: args.seed, scenario });
  }

  for (let t = 0; t < args.ticks; t++) {
    stepBots(sim);
    stepStage2(sim);
  }

  if (args.json) {
    const out = JSON.stringify(sim, null, 2);
    console.log(out);
  } else {
    console.log(`Тиков: ${args.ticks}, сид: ${args.seed}`);
    console.log(`Планет: ${sim.planets.length}, кораблей: ${sim.ships.length}`);
    console.log(`Кредиты: ${sim.credits}`);
  }
}

main().catch((e) => {
  console.error("Ошибка:", e);
  process.exit(1);
});
