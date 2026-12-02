import { getErrorMessage } from "../utils/errors";
import { AuthProvider } from "@refinedev/core";
import { 
  loginApi, 
  registerApi, 
  logoutApi, 
  checkAuthApi, 
  getIdentityApi 
} from "./authApi";
import { queryClient } from "./queryClient";
import { APP_QUERY_ROOTS } from "../hooks/queries";

// [F5] The query cache outlives a session (one QueryClient per tab): drop the
// app's cached data whenever the signed-in user may change.
const dropUserData = () =>
  queryClient.removeQueries({ predicate: (q) => APP_QUERY_ROOTS.has(q.queryKey[0]) });

export interface AuthUser {
  id: number;
  email: string;
}

export const authProvider: AuthProvider = {
  login: async ({ email, password }: { email: string; password: string }) => {
    try {
      dropUserData();
      await loginApi(email, password);
      return {
        success: true,
        redirectTo: "/",
      };
    } catch (error: unknown) {
      return {
        success: false,
        error: {
          name: "LoginError",
          message: getErrorMessage(error) || "Invalid email or password",
        },
      };
    }
  },

  register: async ({ email, password }: { email: string; password: string }) => {
    try {
      dropUserData();
      await registerApi(email, password);
      return {
        success: true,
        redirectTo: "/",
      };
    } catch (error: unknown) {
      return {
        success: false,
        error: {
          name: "RegisterError",
          message: getErrorMessage(error) || "Registration failed",
        },
      };
    }
  },

  logout: async () => {
    try {
      await logoutApi();
    } finally {
      dropUserData();
    }
    return {
      success: true,
      redirectTo: "/login",
    };
  },

  check: async () => {
    const result = await checkAuthApi();
    if (result.authenticated) {
      return {
        authenticated: true,
      };
    }

    return {
      authenticated: false,
      redirectTo: "/login",
      error: new Error("Session expired. Please log in again."),
    };
  },

  getPermissions: async () => null,

  getIdentity: async () => {
    return await getIdentityApi();
  },

  onError: async (error: any) => {
    console.error(error);
    return { error };
  },
};
