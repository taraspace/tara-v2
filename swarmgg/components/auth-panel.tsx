"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { signInWithGoogle as startGoogleSignIn } from "@/lib/orbit-auth";

type UserSummary = {
  email: string | null;
  name: string | null;
} | null;

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3c-1.08.72-2.46 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.95H1.26v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.3A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.58.37-2.3v-3.1H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.4l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.26 6.6l4.01 3.1C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

export function AuthPanel({
  user,
  initialError,
}: {
  user: UserSummary;
  initialError?: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(initialError ?? null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isPending, startTransition] = useTransition();
  const supabase = createClient();

  async function signInWithGoogle() {
    setMessage(null);
    setIsSigningIn(true);
    const result = await startGoogleSignIn();
    if (result.error) {
      setMessage(result.error);
      setIsSigningIn(false);
    } else if (result.opened) {
      setIsSigningIn(false);
      setMessage("Sign-in opened in a new tab. Come back here when you are done.");
    } else {
      // The popup signs in and the bridge refreshes this page; if it is closed without finishing, unlock the button.
      setTimeout(() => setIsSigningIn(false), 90_000);
    }
  }

  async function signOut() {
    setMessage(null);
    const { error } = await supabase.auth.signOut();

    if (error) {
      setMessage(error.message);
      return;
    }

    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <section className="auth" aria-label="Account">
      {user ? (
        <div className="account">
          <span className="account-label">
            Signed in as {user.name ?? user.email ?? "your Google account"}
          </span>
          <button
            className="text-button"
            type="button"
            onClick={signOut}
            disabled={isPending}
          >
            {isPending ? "Signing out..." : "Sign out"}
          </button>
        </div>
      ) : (
        <button
          className="google-button"
          type="button"
          onClick={signInWithGoogle}
          disabled={isSigningIn}
        >
          <GoogleIcon />
          <span>
            {isSigningIn ? "Redirecting..." : "Continue with Google"}
          </span>
        </button>
      )}

      {message ? (
        <p className="auth-message" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
