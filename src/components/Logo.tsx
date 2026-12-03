import red from "@/assets/brand/logo-red.png";
import white from "@/assets/brand/logo-white.png";
import whiteSince from "@/assets/brand/logo-white-since.png";

type Variant = "white" | "auto" | "white-since" | "red";

/** The Hi-Tech logo from the brand kit. "auto" is red on light screens and white in dark mode. */
export function Logo({ variant = "auto", height = 26 }: { variant?: Variant; height?: number }) {
  const img = (src: { src: string; width: number; height: number }, className?: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src.src} alt="Hi-Tech" className={className} height={height} width={Math.round((src.width / src.height) * height)} />
  );
  if (variant === "white") return img(white);
  if (variant === "red") return img(red);
  if (variant === "white-since") return img(whiteSince);
  return <>{img(red, "logo-light")}{img(white, "logo-dark")}</>;
}
