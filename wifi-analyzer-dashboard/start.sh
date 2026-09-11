#!/bin/bash
# Start script for AirGrid Security Dashboard (production mode)

echo "🚀 Starting AirGrid Security Dashboard..."
echo ""

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
    echo "📦 Installing dependencies..."
    npm install --legacy-peer-deps
    echo "✅ Dependencies installed!"
    echo ""
fi

# Build the frontend
echo "🔨 Building frontend..."
npm run build
echo "✅ Frontend built!"
echo ""

# Start the backend (also serves the built frontend)
echo "🌐 Starting server on http://localhost:3001"
echo "   Press Ctrl+C to stop"
echo ""
npm run server
