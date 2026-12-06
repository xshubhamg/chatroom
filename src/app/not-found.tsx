import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black/90 p-4">
      <h1 className="mb-4 text-center text-4xl font-bold tracking-widest text-zinc-300 md:text-6xl">
        404 // NOT FOUND
      </h1>
      <p className="mb-8 text-center font-mono text-zinc-500">
        This route does not exist. Or it self-destructed.
      </p>
      <Link
        href="/"
        className="bg-zinc-800 px-6 py-3 font-mono tracking-widest text-zinc-300 transition-colors hover:bg-zinc-700"
      >
        RETURN HOME
      </Link>
    </div>
  );
}
