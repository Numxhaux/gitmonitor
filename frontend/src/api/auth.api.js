import { post } from "./api";
import { get } from "./api";

const register = (data) => post("/auth/register", data);

const login = (data) => post("/auth/login", data);

const getCurrentUser = () => get("/auth/me");

export {
    register,
    login,
    getCurrentUser,
};