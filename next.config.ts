import type { NextConfig } from "next";

const chatServiceUrl = process.env.REALTIME_SERVICE_URL?.trim();

const nextConfig: NextConfig = {
  output: "standalone",

  typescript: {
    ignoreBuildErrors: true,
  },

  reactStrictMode: false,

  // T7-F19-C2 (acceso unificado): «Pedidos» ya no es una pestaña de /cliente. Los enlaces y las
  // notificaciones ya emitidas con `?tab=pedidos` se redirigen en el servidor a la sección completa,
  // antes de que corra código del cliente: sin carreras con el ChatProvider ni con ClientOrdersPanel,
  // en arranque en frío y en una PWA abierta que navega por una notificación. Next conserva la
  // consulta original (`pedidoId`, `review`, `focusPedido`, `chat`); la página quita `tab`.
  async redirects() {
    return [{
      source: "/cliente",
      has: [{ type: "query", key: "tab", value: "pedidos" }],
      destination: "/cliente/mis-pedidos?pestana=cuenta",
      permanent: false,
    }];
  },

  async rewrites() {
    if (!chatServiceUrl) return [];
    return [{
      source: "/socket.io/:path*",
      destination: `${chatServiceUrl}/socket.io/:path*`,
    }];
  },
};

export default nextConfig;
