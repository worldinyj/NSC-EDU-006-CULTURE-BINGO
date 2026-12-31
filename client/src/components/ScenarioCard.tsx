interface ScenarioCardProps {
  scenarioText: string;
}

export function ScenarioCard({ scenarioText }: ScenarioCardProps) {
  return (
    <section className="scenario" aria-label="현재 라운드 상황">
      <p className="kicker">지금의 상황 · 가상 사례</p>
      <h2>{scenarioText}</h2>
    </section>
  );
}
