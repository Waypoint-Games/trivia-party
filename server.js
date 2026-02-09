const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 6969;

// Game State Management
const gameState = {
    players: {},
    questions: [],
    currentQuestion: null,
    buzzedPlayerId: null,
    boardStatus: {},
    availableGames: [],
    currentGame: null,
    gameStarted: false,
    settings: {
        timerDuration: 10,
        theme: 'classic'
    }
};

function loadGame(gameFile) {
    const filePath = path.join(__dirname, 'games', gameFile);
    if (!fs.existsSync(filePath)) return false;

    const questions = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    gameState.questions = questions;
    gameState.currentGame = gameFile;
    gameState.currentQuestion = null;
    gameState.buzzedPlayerId = null;
    gameState.boardStatus = {};

    questions.forEach(q => {
        gameState.boardStatus[q.id] = 'available';
    });

    // Reset scores for a completely new game load
    Object.values(gameState.players).forEach(p => p.score = 0);

    return true;
}

function scanGames() {
    const gamesDir = path.join(__dirname, 'games');
    if (!fs.existsSync(gamesDir)) {
        fs.mkdirSync(gamesDir);
        return [];
    }
    return fs.readdirSync(gamesDir).filter(f => f.endsWith('.json'));
}

// Initial Setup
gameState.availableGames = scanGames();
if (gameState.availableGames.length > 0) {
    loadGame(gameState.availableGames[0]);
}

app.use(express.static('public'));

let timerInterval = null;

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    gameState.availableGames = scanGames();
    socket.emit('init-game', { gameState });

    socket.on('update-settings', (newSettings) => {
        gameState.settings = { ...gameState.settings, ...newSettings };
        io.emit('settings-updated', gameState.settings);
    });

    socket.on('load-game', (gameFile) => {
        gameState.availableGames = scanGames();
        if (loadGame(gameFile)) {
            io.emit('game-reloaded', gameState);
        }
    });

    socket.on('reset-game', () => {
        // Just reset board and scores for the SAME game
        gameState.currentQuestion = null;
        gameState.buzzedPlayerId = null;
        gameState.gameStarted = false;
        gameState.questions.forEach(q => {
            gameState.boardStatus[q.id] = 'available';
        });
        Object.values(gameState.players).forEach(p => p.score = 0);
        io.emit('game-reloaded', gameState);
    });

    socket.on('reset-board', () => {
        // Reset board status but KEEP scores
        gameState.currentQuestion = null;
        gameState.buzzedPlayerId = null;
        gameState.questions.forEach(q => {
            gameState.boardStatus[q.id] = 'available';
        });
        io.emit('game-reloaded', gameState);
    });

    socket.on('join-player', (name) => {
        gameState.players[socket.id] = { name, score: 0 };
        io.emit('update-players', gameState.players);
    });

    socket.on('start-game', () => {
        gameState.gameStarted = true;
        io.emit('game-started', gameState);
    });

    socket.on('select-question', (questionId) => {
        const question = gameState.questions.find(q => q.id === questionId);
        if (question && gameState.boardStatus[questionId] === 'available') {
            gameState.currentQuestion = question;
            gameState.buzzedPlayerId = null;
            if (timerInterval) clearInterval(timerInterval);
            io.emit('question-selected', question);
        }
    });

    socket.on('buzz', () => {
        if (gameState.currentQuestion && !gameState.buzzedPlayerId) {
            gameState.buzzedPlayerId = socket.id;
            const player = gameState.players[socket.id];
            io.emit('player-buzzed', { id: socket.id, name: player ? player.name : 'Unknown' });

            let timeLeft = gameState.settings.timerDuration;
            io.emit('timer-update', timeLeft);

            if (timerInterval) clearInterval(timerInterval);
            timerInterval = setInterval(() => {
                timeLeft -= 1;
                io.emit('timer-update', timeLeft);
                if (timeLeft <= 0) {
                    clearInterval(timerInterval);
                }
            }, 1000);
        }
    });

    socket.on('evaluate-answer', (isCorrect) => {
        if (gameState.buzzedPlayerId && gameState.currentQuestion) {
            if (timerInterval) clearInterval(timerInterval);
            const player = gameState.players[gameState.buzzedPlayerId];
            if (player) {
                if (isCorrect) {
                    player.score += gameState.currentQuestion.value;
                    gameState.boardStatus[gameState.currentQuestion.id] = 'played';

                    const totalQuestions = gameState.questions.length;
                    const playedQuestions = Object.values(gameState.boardStatus).filter(s => s === 'played').length;

                    if (playedQuestions === totalQuestions) {
                        gameState.gameStarted = false;
                        io.emit('game-over', { players: gameState.players });
                    } else {
                        io.emit('answer-resolved', { correct: true, gameState });
                    }

                    gameState.currentQuestion = null;
                    gameState.buzzedPlayerId = null;
                } else {
                    player.score -= gameState.currentQuestion.value;
                    gameState.buzzedPlayerId = null;
                    io.emit('answer-resolved', { correct: false, gameState });
                }
            }
        }
    });

    socket.on('disconnect', () => {
        if (gameState.players[socket.id]) {
            delete gameState.players[socket.id];
            io.emit('update-players', gameState.players);
        }
    });
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Trivia Party running on https://triviaparty.derekarm.com (mapped to port ${PORT})`);
});
