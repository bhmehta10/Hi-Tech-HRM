// Re-mounts on every screen change, so each screen eases in like a native app.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="screen">{children}</div>;
}
