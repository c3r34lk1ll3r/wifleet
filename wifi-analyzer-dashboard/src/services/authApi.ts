const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';
const TOKEN_KEY = 'wifi_analyzer_token';

// Token management
export const getToken = (): string | null => {
  return localStorage.getItem(TOKEN_KEY);
};

export const setToken = (token: string): void => {
  localStorage.setItem(TOKEN_KEY, token);
};

export const removeToken = (): void => {
  localStorage.removeItem(TOKEN_KEY);
};

// API helpers
const getAuthHeaders = (): HeadersInit => {
  const token = getToken();
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
};

// Auth API calls
export const loginApi = async (email: string, password: string): Promise<{ user: { id: number; email: string }; token: string }> => {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Login failed');
  }
  
  const data = await response.json();
  setToken(data.token);
  return data;
};

export const registerApi = async (email: string, password: string): Promise<{ user: { id: number; email: string }; token: string }> => {
  const response = await fetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Registration failed');
  }
  
  const data = await response.json();
  setToken(data.token);
  return data;
};

export const logoutApi = async (): Promise<void> => {
  try {
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
  } finally {
    removeToken();
  }
};

export const checkAuthApi = async (): Promise<{ authenticated: boolean; user?: { id: number; email: string } }> => {
  const token = getToken();
  if (!token) {
    return { authenticated: false };
  }

  try {
    const response = await fetch(`${API_BASE_URL}/auth/check`, {
      headers: getAuthHeaders(),
    });

    if (!response.ok) {
      return { authenticated: false };
    }

    const data = await response.json();
    if (!data.authenticated) {
      removeToken();
    }
    return data;
  } catch {
    return { authenticated: false };
  }
};

export const getIdentityApi = async (): Promise<{ id: number; email: string } | null> => {
  const token = getToken();
  if (!token) {
    return null;
  }

  try {
    const response = await fetch(`${API_BASE_URL}/auth/identity`, {
      headers: getAuthHeaders(),
    });
    
    if (!response.ok) {
      return null;
    }
    
    return await response.json();
  } catch {
    return null;
  }
};

// User Profile types
export interface UserProfile {
  display_name: string | null;
  device_ip: string | null;
  device_port: number;
  api_key: string | null;
  preferred_band: 'all' | '2.4GHz' | '5GHz';
  auto_scan_on_connect: boolean;
  /** [F3] UI theme mode; 'system' follows the OS. */
  theme?: 'light' | 'dark' | 'system';
}

// Profile API calls
export const getProfileApi = async (): Promise<UserProfile> => {
  const response = await fetch(`${API_BASE_URL}/profile`, {
    headers: getAuthHeaders(),
  });
  
  if (!response.ok) {
    throw new Error('Failed to get profile');
  }
  
  return await response.json();
};

export const saveProfileApi = async (profile: Partial<UserProfile>): Promise<UserProfile> => {
  const response = await fetch(`${API_BASE_URL}/profile`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(profile),
  });
  
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Failed to save profile');
  }
  
  const data = await response.json();
  return data.profile;
};
