/** The signed-in user, as the rest of the code sees it (`@CurrentUser()`). */
export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'sales' | 'management';
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: SessionUser;
  }
}
