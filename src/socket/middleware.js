import { auth } from "../config/auth.js";

/**
 * Socket.io handshake auth: accepts the better-auth session cookie and
 * attaches the user to `socket.user`. Never logs session objects or tokens.
 */
const authMiddleware = async (socket, next) => {
    try {
        const cookie = socket.handshake.headers.cookie;
        const session = cookie
            ? await auth.api.getSession({ headers: { cookie } })
            : null;

        if (!session?.user?.id) {
            return next(new Error("Authentication failed"));
        }

        socket.user = { ...session.user, id: session.user.id };
        next();
    } catch (err) {
        console.error("[socket] Auth error:", err?.message || err);
        next(new Error("Authentication failed"));
    }
};

export default authMiddleware;
