import { BlockList, isIP } from 'node:net';
import { CLOUD_ENDPOINTS, isCloud } from '../../agents/profile-defaults';

type Addressed = { pool: string | null; provider: string | null; base_url: string | null };

const OWN_NETWORK = new BlockList();
OWN_NETWORK.addSubnet('127.0.0.0', 8);
OWN_NETWORK.addSubnet('10.0.0.0', 8);
OWN_NETWORK.addSubnet('172.16.0.0', 12);
OWN_NETWORK.addSubnet('192.168.0.0', 16);
OWN_NETWORK.addSubnet('169.254.0.0', 16);
OWN_NETWORK.addAddress('::1', 'ipv6');
OWN_NETWORK.addSubnet('fc00::', 7, 'ipv6');
OWN_NETWORK.addSubnet('fe80::', 10, 'ipv6');

function isOwnNetwork(hostname: string) {
	const host = hostname.replace(/^\[|\]$/g, '');
	const family = isIP(host);
	if (family) return OWN_NETWORK.check(host, family === 4 ? 'ipv4' : 'ipv6');
	// no public provider can be reached under a name without a dot or under .local or .localhost
	return !host.includes('.') || /\.(local|localhost)$/.test(host);
}

/** The host the profile's requests go to, undefined if its address is unreadable. */
export function hostOf({ provider, base_url }: Omit<Addressed, 'pool'>): string | undefined {
	const address = isCloud(provider) ? CLOUD_ENDPOINTS[provider].baseURL : base_url;
	return URL.parse(address ?? '')?.hostname || undefined;
}

/** The pool alone proves nothing: it is preset to local, whatever address the human types in. */
export function worksLocally(profile: Addressed) {
	if (profile.pool !== 'local') return false;
	const host = hostOf(profile);
	return host !== undefined && isOwnNetwork(host);
}
