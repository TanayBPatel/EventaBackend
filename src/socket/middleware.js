import { auth } from "../config/auth.js";

const authMiddleware = async (socket, next) => {
    try {
        let session;
        
        // Try cookie first (for browser clients)
        if (socket.handshake.headers.cookie) {
            console.log("Attempting session lookup with cookie...");
            session = await auth.api.getSession({
                headers: { cookie: socket.handshake.headers.cookie },
            });
            // console.log("Session from cookie:", session);
        } else {
            console.log("No cookie header found!");
        }
        
        // // If no cookie, try auth token (for Node.js/non-browser clients)
        // if (!session && socket.handshake.auth?.token) {
        //     console.log("Attempting session lookup with auth token...");
        //     const cookieHeader = `better-auth.session_token=${socket.handshake.auth.token}`;
        //     session = await auth.api.getSession({
        //         headers: { cookie: cookieHeader },
        //     });
        //     console.log("Session from token:", session);
        // }

        console.log("Final session:", session);

        if (!session) {
            console.log(" No session found - rejecting connection");
            return next(new Error("Authentication failed"));
        }

        const user = { ...session.user, id: session.user.id };

        if (!user || !user.id) {
            console.log(" No user in session - rejecting connection");
            return next(new Error("Invalid or expired token"));
        }

        console.log("✅ Auth successful for user:", user.id);
        socket.user = user;
        next();
    } catch (err) {
        console.error("❌ Auth error:", err);
        next(err);
    }
};

export default authMiddleware;