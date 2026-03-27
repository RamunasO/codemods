import clsx from "clsx";

export function Cx({
  cond,
  size,
}: {
  cond: boolean;
  size: string;
}) {
  const classes = clsx(
    "p-10",
    cond && "pl-[10px]",
    size,
    cond ? "mb-8" : "mb-10"
  );
  return <div className={classes} />;
}
