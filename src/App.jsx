import { useEffect, useState } from "react";
import "dialkit/styles.css";
import "./app.css";
import Home from "./Home.jsx";
import Viewer from "./Viewer.jsx";
import { banks, entries } from "./registry.js";

const readRoute = () => window.location.hash.replace(/^#\/?/, "");

export default function App() {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const entry = entries.find((e) => e.id === route);
  if (!entry) return <Home />;
  const bank = banks.find((b) => b.id === entry.bank);
  return <Viewer key={entry.id} entry={entry} bank={bank} />;
}
