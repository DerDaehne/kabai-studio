import { describe, expect, it } from 'vitest';
import { worksLocally } from './locality';

const at = (base_url: string | null, pool = 'local', provider = 'openai-compatible') =>
	worksLocally({ pool, provider, base_url });

describe('what counts as working locally', () => {
	it.each([
		'http://127.0.0.1:8080/v1',
		'http://127.9.9.9/v1',
		'http://[::1]:8080/v1',
		'http://localhost:11434',
		'http://ollama.localhost/v1',
		'http://10.1.2.3/v1',
		'http://172.16.0.1/v1',
		'http://172.31.255.254/v1',
		'http://172.16.0.20:8080/v1',
		'http://192.168.0.0/v1',
		'http://169.254.10.1/v1',
		'http://[fc00::1]/v1',
		'http://[fd12:3456::1]/v1',
		'http://[fe80::1]/v1',
		'http://[::ffff:172.16.0.20]/v1',
		'http://gpu-box:8080/v1',
		'http://gpu-box.local:8080/v1'
	])('takes %s for local', (url) => {
		expect(at(url)).toBe(true);
	});

	it.each([
		'https://models.example.com/v1',
		'https://localhost.example.com/v1',
		'https://local.example.com/v1',
		'https://gpu.local.example.com/v1',
		'https://models.notlocal/v1',
		'http://192.169.0.1/v1',
		'http://127.0.0.1.example.com/v1',
		'http://172.15.0.1/v1',
		'http://172.32.0.1/v1',
		'http://192.0.2.1/v1',
		'http://[2001:db8::1]/v1',
		'http://[fec0::1]/v1',
		'http://[::ffff:192.0.2.1]/v1',
		'http://models.example.com:80@192.0.2.1/v1',
		'localhost:8080/v1',
		'not an address',
		'',
		null
	])('takes %s for online', (url) => {
		expect(at(url)).toBe(false);
	});

	it('takes a local address outside the local pool for online', () => {
		expect(at('http://127.0.0.1:8080/v1', 'cloud')).toBe(false);
	});

	it('takes a cloud provider for online whatever address the profile carries', () => {
		expect(at('http://127.0.0.1:8080/v1', 'local', 'anthropic')).toBe(false);
	});
});
