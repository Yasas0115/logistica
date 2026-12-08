import { ApiClient } from './api';
import { makePingSender } from './pingSender';
import { PingQueue } from './queue';
import { plainKV, secureKV } from './storage';

/** Where the API runs. On a phone this must be the computer's address on the Wi-Fi, not localhost. */
export const API_URL: string = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';

export const api = new ApiClient(API_URL, secureKV);
export const queue = new PingQueue(plainKV, makePingSender(api));
