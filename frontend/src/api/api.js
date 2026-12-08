import axios from "axios";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://gitmonitor-h66x.onrender.com/api";

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const get = async (url, config = {}) => {
  const res = await api.get(url, config);
  return res.data;
};

export const post = async (url, data = {}, config = {}) => {
  const res = await api.post(url, data, config);
  return res.data;
};

export const put = async (url, data = {}, config = {}) => {
  const res = await api.put(url, data, config);
  return res.data;
};

export const patch = async (url, data = {}, config = {}) => {
  const res = await api.patch(url, data, config);
  return res.data;
};

export const del = async (url, config = {}) => {
  const res = await api.delete(url, config);
  return res.data;
};