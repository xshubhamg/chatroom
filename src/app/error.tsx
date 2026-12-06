"use client";

import Link from "next/link";

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black/90 p-4">
      <h1 className="mb-4 text-center text-4xl font-bold tracking-widest text-red-500 md:text-6xl">
        SOMETHING BROKE
      </h1>
      <p className="mb-8 text-center font-mono text-zinc-500">
        An unexpected error occurred. Your messages are safe in Redis.
      </p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={reset}
          className="cursor-pointer bg-zinc-100 px-6 py-3 font-mono tracking-widest text-black transition-colors hover:bg-white"
        >
          RETRY
        </button>
        <Link
          href="/"
          className="bg-zinc-800 px-6 py-3 font-mono tracking-widest text-zinc-300 transition-colors hover:bg-zinc-700"
        >
          HOME
        </Link>
      </div>
    </div>
  );
}
