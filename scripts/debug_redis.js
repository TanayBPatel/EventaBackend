import { createClient } from 'redis';
import dotenv from 'dotenv';
dotenv.config();

const run = async () => {
    const url = process.env.REDIS_URL || 'redis://localhost:6379';
    console.log(`Connecting to Redis at ${url}...`);
    
    const client = createClient({ url });
    
    client.on('error', err => console.error('Redis Client Error', err));
    
    await client.connect();
    console.log('Connected!');
    
    const key = `test:${Date.now()}`;
    console.log(`Setting key ${key}...`);
    await client.setEx(key, 10, 'foobar');
    console.log('Key set.');
    
    console.log(`Getting key ${key}...`);
    const val = await client.get(key);
    console.log(`Got value: ${val}`);
    
    await client.disconnect();
    console.log('Disconnected.');
};

run().catch(console.error);