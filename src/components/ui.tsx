import { Icon } from "./Icon";

export function PageHead({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export function Alert({ kind, children }: { kind?: "error" | "warn" | "info"; children: React.ReactNode }) {
  return (
    <div className={`alert ${kind ?? ""}`} role={kind === "error" ? "alert" : "status"}>
      <Icon name={kind === "error" || kind === "warn" ? "alert" : "check"} />
      <div>{children}</div>
    </div>
  );
}

export function CardHead({ icon, title, children }: { icon?: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="card-head">
      <h2>{icon && <Icon name={icon} />}{title}</h2>
      {children}
    </div>
  );
}

export function Empty({ icon = "inbox", children }: { icon?: string; children: React.ReactNode }) {
  return <div className="empty"><Icon name={icon} />{children}</div>;
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export function Avatar({ name }: { name: string }) {
  return <span className="avatar" aria-hidden="true">{initials(name)}</span>;
}

export function Person({ name, sub }: { name: string; sub?: React.ReactNode }) {
  return (
    <span className="person">
      <Avatar name={name} />
      <span><b style={{ fontWeight: 600 }}>{name}</b>{sub && <small>{sub}</small>}</span>
    </span>
  );
}
