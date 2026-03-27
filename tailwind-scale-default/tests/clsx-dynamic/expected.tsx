import clsx from "clsx";

export function Cx({
  cond,
  size,
}: {
  cond: boolean;
  size: string;
}) {
  const classes = clsx(
    "p-2.5",
    cond && "pl-2.5",
    size,
    cond ? "mb-2" : "mb-2.5"
  );
  return <div className={classes} />;
}
