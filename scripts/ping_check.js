
import fetch from 'node-fetch';
const BASE_URL = 'http://127.0.0.1:5001/api';

async function check() {
    console.log("Pinging...");
    try {
        const res = await fetch(`${BASE_URL}/ping`); // Default 30s timeout?
        const txt = await res.text();
        console.log("Response:", txt);
    } catch (e) {
        console.error("Error:", e.message);
    }
}
check();
