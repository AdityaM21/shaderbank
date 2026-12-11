import { useEffect, useMemo, useRef, useState } from "react";
import { banks, entries } from "./registry.js";
import { defaultsFromConfig } from "./lib/defaults.js";

// A live preview only runs while its card is on screen, so a long bank does
// not keep every GPU context alive at once.
function Preview({ entry }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  const params = useMemo(() => defaultsFromConfig(entry.config), [entry]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "100px" }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="card-preview" ref={ref} aria-hidden="true">
      {visible && <entry.Canvas params={params} preview />}
    </div>
  );
}

function Bank({ bank }) {
  const items = entries.filter((entry) => entry.bank === bank.id);
  return (
    <section className="bank" aria-labelledby={`bank-${bank.id}`}>
      <header className="home-header">
        <h2 id={`bank-${bank.id}`}>{bank.title}</h2>
        <p>
          {items.length} {bank.noun[items.length === 1 ? 0 : 1]}
        </p>
      </header>
      <ul className="card-grid">
        {items.map((entry) => (
          <li key={entry.id}>
            <a className="card" href={`#/${entry.id}`}>
              <Preview entry={entry} />
              <div className="card-meta">
                <span className="card-title">{entry.title}</span>
                <span className="card-tech">{entry.tech}</span>
                <span className="card-credit">{entry.credit}</span>
              </div>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Home() {
  return (
    <main className="home">
      <h1 className="visually-hidden">ShaderBank and CreativeBank</h1>
      {banks.map((bank) => (
        <Bank key={bank.id} bank={bank} />
      ))}
    </main>
  );
}
