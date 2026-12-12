// Shown instantly while a screen loads: grey placeholders in the shape of the page.
export default function Loading() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      <div className="sk sk-title" />
      <div className="sk sk-sub" />
      <div className="sk sk-hero" />
      <div className="sk-card">
        <div className="sk sk-line" style={{ width: "45%" }} />
        <div className="sk-row"><div className="sk sk-tile" /><div className="sk sk-tile" /></div>
      </div>
      <div className="sk-card">
        <div className="sk sk-line" style={{ width: "60%" }} />
        <div className="sk sk-line" />
        <div className="sk sk-line" style={{ width: "80%" }} />
      </div>
    </div>
  );
}
