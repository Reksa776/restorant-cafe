import type { NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authSessionTokenCookie } from "@/lib/auth-cookie";

/** Extra claims carried on the Auth.js user/session objects (role + M3). */
interface SessionExtraClaims {
  role?: string;
  sessionVersion?: number;
  /**
   * Slug of the tenant the session was issued for. Middleware (and
   * requireRestaurantContext) compare it with the request's subdomain so a
   * session can never be used on another store's host.
   */
  restaurantSlug?: string;
}

export default {
  pages: {
    signIn: "/login",
  },
  // Same name and HOST-ONLY scope as the Node instance in `src/lib/auth.ts`,
  // so the edge middleware reads exactly the cookie `signIn` writes. No
  // `Domain=` attribute: a session never travels to another subdomain.
  cookies: {
    sessionToken: authSessionTokenCookie(),
  },
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize() {
        // authorize() is NOT called in edge/middleware context.
        // It only runs in Node.js runtime (API routes, server actions).
        // Return null here — the real logic lives in auth.ts.
        return null;
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      // `user` is only present on sign-in (and on an explicit session update),
      // so the version is stamped ONCE per login and carried unchanged by every
      // later request — that is what makes revocation possible.
      if (user) {
        const extra = user as unknown as SessionExtraClaims;
        token.id = user.id;
        token.role = extra.role;
        // Session version — bumped on LOGOUT, password change and
        // deactivation. `?? 1` is deliberately fail-closed: it matches the
        // schema default, so a token minted without a version claim can never
        // accidentally equal a real row's version.
        token.sessionVersion = extra.sessionVersion ?? 1;
        token.restaurantSlug = extra.restaurantSlug;
      }
      return token;
    },
    // NOTE: the database check (user exists / isActive / sessionVersion
    // matches) CANNOT run here — this config is also executed by the Edge
    // middleware, which has no DB access. It is enforced on every Node request
    // in `requireRestaurantContext()` (src/lib/auth-helpers.ts), and a rejected
    // session is turned into a clean sign-out by the axios interceptor.
    async session({ session, token }) {
      if (session.user) {
        const extra = session.user as unknown as SessionExtraClaims;
        session.user.id = token.id as string;
        extra.role = token.role as string;
        extra.sessionVersion = token.sessionVersion as number;
        extra.restaurantSlug = token.restaurantSlug as string;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
