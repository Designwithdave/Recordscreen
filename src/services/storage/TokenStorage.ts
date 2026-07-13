export interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  expiry_date: number;
  scope: string;
  token_type: string;
  accountEmail?: string;
}

export interface TokenStorage {
  saveTokens(provider: string, tokens: GoogleTokens): Promise<void>;
  loadTokens(provider: string): Promise<GoogleTokens | null>;
  clearTokens(provider: string): Promise<void>;
  getAccountEmail(provider: string): Promise<string | null>;
}
