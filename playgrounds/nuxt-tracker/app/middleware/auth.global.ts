const GUEST_PAGES = new Set(["/login", "/signup"]);

/** Sends guests to the login page, and signed-in users away from the login and signup pages. */
export default defineNuxtRouteMiddleware((to) => {
  const { loggedIn } = useUserSession();
  const isGuestPage = GUEST_PAGES.has(to.path);

  if (!loggedIn.value && !isGuestPage) return navigateTo("/login");
  if (loggedIn.value && isGuestPage) return navigateTo("/");
});
