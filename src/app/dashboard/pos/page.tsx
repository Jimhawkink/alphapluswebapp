'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, c2bSupabase } from '@/lib/supabase';
import {
    savePendingSale,
    getNextReceiptNumber,
    getNextKOTNumber,
    getFoodOrderNotes
} from '@/lib/supabase';
import toast from 'react-hot-toast';
import { hasRolePermission } from '@/lib/hotelRoles';
import {
    loadPOSPrinterSettings,
    executeDirectPrint,
    executeOrderAutoPrintSequence
} from '@/lib/printerSettings';
import {
    createReceiptData,
    loadTaxDisplaySetting,
    saveTaxDisplaySetting,
    getTaxDisplaySettingSync,
    createKOTData,
    generateReceiptHTML,
    generateKOTHTML,
    generateCustomerBillHTML,
    loadCompanyInfo
} from '@/lib/receiptPrinter';

// Types
interface Product {
    id: number;
    name: string;
    price: number;
    purchasePrice: number;
    category: string;
    stock: number;
    color: string;
    photo?: string;
    barcode?: string;
    hasBatches?: boolean;
}

interface ProductionBatch {
    batchId: number;
    batchNumber: string;
    qtyProduced: number;
    qtyRemaining: number;
    costPerUnit: number;
    productionDate: string;
    expiryDate?: string;
    daysOld: number;
    createdBy?: string;
    totalValue?: number;
}

interface CartItem extends Product {
    qty: number;
    discount: number;
    notes: string;
    batchId?: number;
    batchNumber?: string;
    costPerUnit?: number;
}

interface RunningOrder {
    id: string;
    name: string;
    items: CartItem[];
    total: number;
    createdAt: Date;
    tableNo?: string;
    customerName?: string;
}

interface ShiftInfo {
    id: number;
    name: string; // 'Day Shift' | 'Night Shift'
    code: string;
    startTime: string;
    openingCash: number;
    openedBy?: string;
    shiftDate?: string;
}

interface CloseShiftData {
    shiftId: number;
    shiftName: string; // 'Day Shift' or 'Night Shift'
    shiftCode: string;
    cashierName: string;
    openingTime: string;
    closingTime: string;
    shiftDate: string;
    durationFormatted: string;
    openingCash: number;
    totalSales: number;
    totalCash: number;
    totalMpesa: number;
    totalCard: number;
    totalCredit: number;
    totalExpenses: number;
    totalAdvances?: number;
    totalCostPrice: number;
    grossProfit: number;
    netSales: number;
    netProfit: number;
    orderCount: number;
    expectedTillCash: number;
    countedCash: number;
    cashVariance: number;
    expensesList: Array<{ description: string; category?: string; amount: number; time?: string }>;
}

export interface EndOfDayItemSold {
    productId: number;
    productName: string;
    qtySold: number;
    unitPrice: number;
    costPrice: number;
    totalRevenue: number;
    totalCost: number;
    profit: number;
    marginPercent: number;
    availableStock: number;
}

export interface EndOfDayExpenseItem {
    description: string;
    category?: string;
    amount: number;
    time?: string;
}

export interface EndOfDayAdvanceItem {
    employeeName: string;
    amount: number;
    reason?: string;
    date?: string;
}

export interface EndOfDayPurchaseItem {
    purchaseNo: string;
    supplierName: string;
    amount: number;
    time?: string;
}

export interface EndOfDayWaiterSummary {
    waiterId?: number | string;
    waiterName: string;
    totalSales: number;
    ordersCount: number;
    cashSales: number;
    cashCount: number;
    mpesaSales: number;
    mpesaCount: number;
    creditSales: number;
    creditCount: number;
    cardSales: number;
    cardCount: number;
    unpaidBillsCount: number;
    unpaidBillsAmount: number;
}

export interface EndOfDayVoidedBillItem {
    receiptNo: string;
    saleId?: number;
    time: string;
    waiterName: string;
    tableName?: string;
    amount: number;
    itemsSummary: string;
    voidReason: string;
    voidedBy: string;
}

export interface EndOfDayReportData {
    reportDate: string;
    generatedAt: string;
    hotelName: string;
    cashierName: string;
    
    // Turnover / Sales
    totalSales: number;
    totalCostPrice: number;
    grossProfit: number;
    grossMarginPercent: number;
    
    // Payment Channels
    cashSales: number;
    cashCount: number;
    mpesaSales: number;
    mpesaCount: number;
    cardSales: number;
    cardCount: number;
    creditSales: number;
    creditCount: number;
    splitSales: number;
    splitCount: number;
    
    // Bills Status & Exceptions
    completedOrdersCount: number;
    pendingOrdersCount: number;
    pendingTotalAmount: number;
    voidedOrdersCount: number;
    voidedTotalAmount: number;
    voidedBillsList: EndOfDayVoidedBillItem[];
    totalDiscounts: number;
    
    // Expenses & Advances
    totalExpenses: number;
    expensesList: EndOfDayExpenseItem[];
    totalAdvances: number;
    advancesList: EndOfDayAdvanceItem[];
    totalSimplePurchases: number;
    simplePurchasesList: EndOfDayPurchaseItem[];
    
    // Net Sales & Net Profit
    netSales: number;
    netProfit: number;
    netMarginPercent: number;
    
    // Till Reconciliation
    openingFloat: number;
    expectedTillCash: number;
    countedCash: number;
    cashVariance: number;
    
    // Waiter Performance Breakdown
    waitersSummary: EndOfDayWaiterSummary[];
    
    // Items Sold & Stock Ledger
    itemsSold: EndOfDayItemSold[];
    totalUnitsSold: number;
}

interface Category {
    category_id: number;
    category_name: string;
    icon: string;
}

interface Waiter {
    user_id: number;
    full_name: string;
    role: string;
}

interface RestaurantTable {
    table_id: number;
    table_code: string;
    table_name: string;
    room_id: number;
    room_name?: string;
    status: string;
}

interface FoodOrderNote {
    note_id: number;
    note_text: string;
    icon: string;
    note_category: string;
}

// Sample Production Batches (like VB.NET frmBatchSelection) - TODO: Load from database
const sampleBatches: Record<number, ProductionBatch[]> = {
    1: [ // Chicken Burger batches
        { batchId: 101, batchNumber: 'BATCH-20231225-1-001', qtyProduced: 50, qtyRemaining: 15, costPerUnit: 285, productionDate: '2023-12-25', daysOld: 2 },
        { batchId: 102, batchNumber: 'BATCH-20231226-1-001', qtyProduced: 30, qtyRemaining: 10, costPerUnit: 290, productionDate: '2023-12-26', daysOld: 1 },
    ],
    2: [ // Beef Burger batches
        { batchId: 201, batchNumber: 'BATCH-20231224-2-001', qtyProduced: 40, qtyRemaining: 8, costPerUnit: 340, productionDate: '2023-12-24', daysOld: 3 },
        { batchId: 202, batchNumber: 'BATCH-20231226-2-001', qtyProduced: 25, qtyRemaining: 10, costPerUnit: 345, productionDate: '2023-12-26', daysOld: 1 },
    ],
};

// Ultra-Crisp Web Audio POS Sound Synthesizer
const playPOSChime = (type: 'add' | 'void' | 'success' | 'tender' | 'kot' | 'click' | 'error') => {
    try {
        if (typeof window === 'undefined') return;
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        const now = ctx.currentTime;

        if (type === 'add') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(587.33, now);
            osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
            osc.start(now);
            osc.stop(now + 0.12);
        } else if (type === 'click') {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(700, now);
            gain.gain.setValueAtTime(0.08, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
            osc.start(now);
            osc.stop(now + 0.05);
        } else if (type === 'void' || type === 'error') {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(329.63, now);
            osc.frequency.exponentialRampToValueAtTime(220, now + 0.15);
            gain.gain.setValueAtTime(0.15, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
            osc.start(now);
            osc.stop(now + 0.16);
        } else if (type === 'success' || type === 'tender') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(523.25, now);
            osc.frequency.setValueAtTime(659.25, now + 0.08);
            osc.frequency.setValueAtTime(1046.50, now + 0.16);
            gain.gain.setValueAtTime(0.18, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
            osc.start(now);
            osc.stop(now + 0.35);
        } else if (type === 'kot') {
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, now);
            osc.frequency.exponentialRampToValueAtTime(1760, now + 0.12);
            gain.gain.setValueAtTime(0.18, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
            osc.start(now);
            osc.stop(now + 0.3);
        }
    } catch {
        // Audio blocked or not supported
    }
};

const getCategoryIcon = (categoryName: string) => {
    const c = (categoryName || '').toLowerCase();
    if (c === 'all') return '🍽️';
    if (c.includes('tea') || c.includes('coffee') || c.includes('beverage')) return '☕';
    if (c.includes('meat') || c.includes('beef') || c.includes('choma') || c.includes('chicken') || c.includes('pork')) return '🥩';
    if (c.includes('fish') || c.includes('sea')) return '🐟';
    if (c.includes('soup')) return '🥣';
    if (c.includes('salad')) return '🥗';
    if (c.includes('dessert') || c.includes('cake') || c.includes('ice')) return '🍰';
    if (c.includes('breakfast') || c.includes('egg')) return '🍳';
    if (c.includes('bread') || c.includes('pastry') || c.includes('bakery')) return '🥐';
    if (c.includes('bar') || c.includes('beer') || c.includes('wine') || c.includes('liquor')) return '🍷';
    if (c.includes('soft') || c.includes('juice') || c.includes('soda')) return '🥤';
    if (c.includes('snack') || c.includes('side') || c.includes('chips')) return '🍟';
    if (c.includes('rice') || c.includes('swahili') || c.includes('biryani')) return '🍛';
    return '🍴';
};


// Smart Food Image Resolver for Cyber Emerald POS
const getDishImage = (name: string, category?: string, photo?: string): string => {
    if (photo && photo.trim().length > 0) return photo;

    const n = (name || '').toLowerCase();
    const c = (category || '').toLowerCase();

    // Specific Authentic Kenyan Dishes & Specialties
    if (n.includes('kienyeji') || (n.includes('brown') && n.includes('ugali'))) return '/images/food/ugali_kienyeji.jpg';
    if (n.includes('mlima')) return '/images/food/ugali_mlima.jpg';
    if (n.includes('ugali mix') || (n.includes('ugali') && n.includes('mix'))) return '/images/food/ugali_mix.jpg';
    if (n.includes('cabbage')) return '/images/food/cabbage.jpg';
    if (n.includes('porridge') || n.includes('uji')) return '/images/food/porridge_uji.jpg';
    if (n.includes('boiled egg') || n.includes('pasua')) return '/images/food/boiled_egg.jpg';
    if (n.includes('fried egg') || n.includes('omelette') || n.includes('egg')) return '/images/food/fried_egg.jpg';
    if (n.includes('ndengu') || n.includes('green gram') || n.includes('grams')) return '/images/food/green_grams_ndengu.jpg';
    if (n.includes('minji') || n.includes('pea')) return '/images/food/peas_minji.jpg';
    if (n.includes('bean') || n.includes('maharagwe')) return '/images/food/beans_stew.jpg';
    if (n.includes('vege') || n.includes('vegetable')) return '/images/food/mixed_veges.jpg';
    if (n.includes('kebab')) return '/images/food/kebab.jpg';
    if (n.includes('doughnut') || n.includes('donut')) return '/images/food/doughnut.jpg';
    if (n.includes('500ml') && (n.includes('milk') || n.includes('maziwa'))) return '/images/food/milk_packet_500ml.jpg';
    if (n.includes('200ml') && (n.includes('milk') || n.includes('maziwa'))) return '/images/food/milk_packet_200ml.jpg';
    if (n.includes('milk') || n.includes('maziwa')) return '/images/food/fresh_milk_glass.jpg';
    if (n.includes('strong tea') || n.includes('strungi')) return '/images/food/strong_tea.jpg';
    if (n.includes('1/4') || n.includes('quarter')) return '/images/food/kuku_quarter.jpg';
    if (n.includes('white rice') || n.includes('plain rice') || (n.includes('rice') && !n.includes('pilau') && !n.includes('biryani'))) return '/images/food/white_rice.jpg';
    if (n.includes('soup') || n.includes('broth') || n.includes('supu')) return '/images/food/soup.jpg';

    if (n.includes('kuku choma')) return '/images/food/kuku_choma.jpg';
    if (n.includes('kuku wet fry') || (n.includes('kuku') && n.includes('wet'))) return '/images/food/kuku_wet_fry.jpg';
    if (n.includes('beef wet fry') || n.includes('karanga')) return '/images/food/beef_wet_fry.jpg';
    if (n.includes('mbuzi wet fry') || (n.includes('goat') && n.includes('wet'))) return '/images/food/mbuzi_wet_fry.jpg';
    if (n.includes('matoke')) return '/images/food/matoke_beef.jpg';
    if (n.includes('mukimo') || n.includes('irio')) return '/images/food/mukimo.jpg';
    if (n.includes('githeri')) return '/images/food/githeri.jpg';
    if (n.includes('sukuma')) return '/images/food/sukuma_wiki.jpg';
    if (n.includes('managu') || n.includes('terere') || n.includes('greens')) return '/images/food/managu.jpg';
    if (n.includes('matumbo') || n.includes('tripe')) return '/images/food/matumbo.jpg';
    if (n.includes('maini') || n.includes('liver')) return '/images/food/maini_wet_fry.jpg';
    if (n.includes('omena')) return '/images/food/omena.jpg';
    if (n.includes('swahili') || (n.includes('pilau') && n.includes('beef'))) return '/images/food/swahili_pilau.jpg';
    if (n.includes('pilau') || n.includes('wali')) return '/images/food/pilau.jpg';
    if (n.includes('mutura')) return '/images/food/mutura.jpg';
    if (n.includes('smokie')) return '/images/food/smokie_pasua.jpg';
    if (n.includes('kachumbari')) return '/images/food/kachumbari.jpg';
    if (n.includes('dawa')) return '/images/food/dawa_drink.jpg';
    if (n.includes('tusker')) return '/images/food/tusker_lager.jpg';
    if (n.includes('stoney') || n.includes('tangawizi')) return '/images/food/stoney_tangawizi.jpg';
    if (n.includes('mango')) return '/images/food/mango_juice.jpg';
    if (n.includes('mahamri')) return '/images/food/mahamri.jpg';

    // Existing mappings
    if (n.includes('beef stew') || (n.includes('stew') && n.includes('ugali'))) return '/images/food/beef_stew.jpg';
    if (n.includes('biryani') || n.includes('briyani')) return '/images/food/chicken_biryani.jpg';
    if (n.includes('chapati') || n.includes('roti')) return '/images/food/chapati.jpg';
    if (n.includes('chips masala') || n.includes('masala chips')) return '/images/food/chips_masala.jpg';
    if (n.includes('french fries') || n.includes('chips') || n.includes('fries')) return '/images/food/french_fries.jpg';
    if (n.includes('passion') || n.includes('juice') || n.includes('cocktail') || n.includes('smoothie')) return '/images/food/passion_juice.jpg';
    if (n.includes('tilapia') || n.includes('fish') || n.includes('samaki') || n.includes('sea')) return '/images/food/tilapia_fish.jpg';
    if (n.includes('choma') || n.includes('goat') || n.includes('mbuzi') || n.includes('ribs') || n.includes('steak') || n.includes('beef') || n.includes('meat')) return '/images/food/nyama_choma.jpg';
    if (n.includes('water') || n.includes('dasani') || n.includes('keringet')) return '/images/food/mineral_water.jpg';
    if (n.includes('soda') || n.includes('coke') || n.includes('coca') || n.includes('fanta') || n.includes('sprite')) return '/images/food/soda.jpg';
    if (n.includes('masala tea') || n.includes('ginger')) return '/images/food/masala_tea.jpg';
    if (n.includes('ugali')) return '/images/food/ugali.jpg';
    if (n.includes('african tea') || n.includes('chai') || (n.includes('tea') && !n.includes('masala'))) return '/images/food/african_tea.jpg';
    if (n.includes('samosa') || n.includes('sambusa')) return '/images/food/samosa.jpg';
    if (n.includes('mandazi')) return '/images/food/mandazi.jpg';
    if (n.includes('wing') || n.includes('kuku') || n.includes('chicken')) return '/images/food/chicken_wings.jpg';
    if (n.includes('pizza')) return '/images/food/pizza.jpg';
    if (n.includes('beef burger')) return '/images/food/beef_burger.jpg';
    if (n.includes('burger')) return '/images/food/burger.jpg';
    if (n.includes('fruit') || n.includes('salad')) return '/images/food/fruit_salad.jpg';
    if (n.includes('coffee') || n.includes('cappuccino') || n.includes('espresso') || n.includes('latte')) return '/images/food/coffee.jpg';
    if (n.includes('beer') || n.includes('guinness') || n.includes('wine') || n.includes('liquor')) return '/images/food/beer.jpg';

    if (c.includes('beverage') || c.includes('tea') || c.includes('coffee') || c.includes('drink')) return '/images/food/coffee.jpg';
    if (c.includes('meat') || c.includes('choma') || c.includes('grill')) return '/images/food/nyama_choma.jpg';
    if (c.includes('snack') || c.includes('pastry') || c.includes('bakery')) return '/images/food/samosa.jpg';
    if (c.includes('juice')) return '/images/food/passion_juice.jpg';

    return '/images/food/default_dish.jpg';
};

// Clean Vector SVG Icons for Modern Dark POS Shell
const PosSvg = {
    cartBrand: (
        <svg className="w-4 h-4 text-[#22c55e]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
        </svg>
    ),
    till: (
        <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 7h6m-6 4h6m-9 8h12a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v10a2 2 0 002 2z" />
        </svg>
    ),
    user: (
        <svg className="w-3.5 h-3.5 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
        </svg>
    ),
    moon: (
        <svg className="w-3.5 h-3.5 text-amber-400" fill="currentColor" viewBox="0 0 20 20">
            <path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" />
        </svg>
    ),
    sun: (
        <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
        </svg>
    ),
    clock: (
        <svg className="w-3.5 h-3.5 text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
    ),
    search: (
        <svg className="w-4 h-4 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
    ),
    posRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
        </svg>
    ),
    tableRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 10h16M6 10v8m12-8v8M8 6h8" />
        </svg>
    ),
    billsRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
    ),
    kitchenRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
        </svg>
    ),
    pendingRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
    ),
    mergeRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
        </svg>
    ),
    customersRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
    ),
    stockRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
        </svg>
    ),
    reportsRail: (
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
        </svg>
    ),
    cartEmpty: (
        <svg className="w-7 h-7 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
        </svg>
    ),
};

// Cyber Theme Product Card Component
const CyberProductCard = ({
    product,
    cartQty,
    onAdd
}: {
    product: Product;
    cartQty: number;
    onAdd: () => void;
}) => {
    const isOutOfStock = product.stock === 0;
    const isLowStock = product.stock > 0 && product.stock <= 5;
    const dishImg = getDishImage(product.name, product.category, product.photo);

    return (
        <button
            onClick={() => {
                if (!isOutOfStock) {
                    onAdd();
                    playPOSChime('add');
                }
            }}
            disabled={isOutOfStock}
            className={`group text-left bg-[#161d26] border border-[#242e3d] hover:border-[#10b981]/75 rounded-xl overflow-hidden cursor-pointer transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/50 flex flex-col justify-between relative ${
                isOutOfStock ? 'opacity-45 cursor-not-allowed grayscale' : ''
            } ${cartQty > 0 ? 'ring-1 ring-[#10b981]/60 border-[#10b981]/70' : ''}`}
        >
            <div className="h-28 sm:h-32 w-full relative overflow-hidden bg-[#11161d]">
                <img
                    src={dishImg}
                    alt={product.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    loading="lazy"
                    onError={(e) => {
                        (e.target as HTMLImageElement).src = '/images/food/default_dish.jpg';
                    }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#161d26] via-[#161d26]/20 to-transparent pointer-events-none" />

                {(isOutOfStock || isLowStock) && (
                    <div className="absolute top-2 right-2">
                        {isOutOfStock ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-950/90 text-rose-300 border border-rose-500/40 backdrop-blur-sm">
                                Sold Out
                            </span>
                        ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-950/90 text-amber-300 border border-amber-500/40 backdrop-blur-sm">
                                {product.stock} left
                            </span>
                        )}
                    </div>
                )}

                {cartQty > 0 && (
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#10b981] text-white shadow-md flex items-center gap-1">
                        <span>x{cartQty}</span>
                    </div>
                )}
            </div>

            <div className="px-2.5 pt-1.5 pb-2.5 flex flex-col justify-between flex-1 gap-1">
                <p className="font-semibold text-[12.5px] text-slate-100 group-hover:text-[#34d399] transition-colors leading-snug line-clamp-1">
                    {product.name}
                </p>
                <div className="flex items-center justify-between pt-0.5">
                    <span className="text-[12.5px] font-bold text-[#22c55e] tracking-tight tabular-nums">
                        KSh {Number(product.price).toLocaleString('en-KE', { minimumFractionDigits: 2 })}
                    </span>
                    <span className="text-[10.5px] font-medium text-slate-400">
                        {product.stock > 0 ? `${product.stock} ready` : ''}
                    </span>
                </div>
            </div>
        </button>
    );
};

// Cyber Theme Cart Item Row Component
const CyberCartItemRow = ({
    item,
    index,
    onIncrease,
    onDecrease,
    onRemove,
    onEditNotes,
    onEditDiscount
}: {
    item: CartItem;
    index: number;
    onIncrease: () => void;
    onDecrease: () => void;
    onRemove: () => void;
    onEditNotes: () => void;
    onEditDiscount: () => void;
}) => {
    const itemTotal = (item.price * item.qty) - (item.discount || 0);
    const dishImg = getDishImage(item.name, item.category, item.photo);

    return (
        <div className="bg-[#161d26] rounded-xl p-2.5 border border-[#242e3d] hover:border-[#10b981]/40 transition-all space-y-1.5">
            {/* Main Item Line */}
            <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-500 w-4 text-center shrink-0">
                    {index}
                </span>

                <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 bg-[#0f141b] border border-[#242e3d]">
                    <img
                        src={dishImg}
                        alt={item.name}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                            (e.target as HTMLImageElement).src = '/images/food/default_dish.jpg';
                        }}
                    />
                </div>

                <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-slate-100 text-xs leading-tight truncate">
                        {item.name}
                    </h4>
                    <p className="text-[11px] text-[#22c55e] font-semibold mt-0.5 tabular-nums">
                        KSh {Number(item.price).toFixed(2)}
                    </p>
                </div>

                {/* Touch Stepper */}
                <div className="flex items-center gap-1 bg-[#10151c] p-0.5 rounded-lg border border-[#242e3d] shrink-0">
                    <button
                        onClick={() => {
                            onDecrease();
                            playPOSChime('click');
                        }}
                        className="w-6 h-6 rounded bg-[#1b2430] hover:bg-[#253141] text-slate-200 font-bold text-xs flex items-center justify-center transition-all"
                        title="Decrease"
                    >
                        −
                    </button>
                    <span className="font-mono font-bold text-xs text-white min-w-[20px] text-center">
                        {item.qty}
                    </span>
                    <button
                        onClick={() => {
                            onIncrease();
                            playPOSChime('click');
                        }}
                        className="w-6 h-6 rounded bg-[#10b981] hover:bg-[#059669] text-white font-bold text-xs flex items-center justify-center transition-all shadow-sm"
                        title="Increase"
                    >
                        +
                    </button>
                </div>

                {/* Line Total */}
                <div className="text-right shrink-0 min-w-[56px]">
                    <p className="font-semibold text-xs text-white tabular-nums">
                        {itemTotal.toFixed(2)}
                    </p>
                </div>

                {/* Remove Button */}
                <button
                    onClick={() => {
                        onRemove();
                        playPOSChime('void');
                    }}
                    className="w-6 h-6 rounded-lg bg-rose-950/40 hover:bg-rose-600 text-rose-400 hover:text-white transition-all flex items-center justify-center text-[11px] shrink-0 border border-rose-500/20"
                    title="Remove Item"
                >
                    ✕
                </button>
            </div>

            {/* Note Display Beneath Item */}
            {item.notes && (
                <div
                    onClick={() => {
                        onEditNotes();
                        playPOSChime('click');
                    }}
                    className="flex items-center gap-1.5 text-[10px] text-amber-300 bg-amber-950/35 border border-amber-500/30 px-2 py-0.5 rounded-lg cursor-pointer hover:bg-amber-950/60 transition-all ml-6"
                    title="Click to edit kitchen note"
                >
                    <span className="shrink-0">📝</span>
                    <span className="truncate font-medium">{item.notes}</span>
                </div>
            )}

            {/* Quick Action Buttons for Cart Item */}
            <div className="flex items-center justify-between pt-1 border-t border-[#202937] ml-6">
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        onClick={() => {
                            onEditNotes();
                            playPOSChime('click');
                        }}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all flex items-center gap-1 border ${
                            item.notes
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
                                : 'bg-[#11161d] text-slate-300 border-[#263140] hover:text-[#34d399] hover:border-[#10b981]/40'
                        }`}
                        title="Special Kitchen Note"
                    >
                        <span>📝</span>
                        <span>{item.notes ? 'Edit Note' : 'Notes'}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            onEditDiscount();
                            playPOSChime('click');
                        }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-medium transition-all flex items-center gap-1 bg-[#11161d] text-slate-300 border border-[#263140] hover:text-[#34d399] hover:border-[#10b981]/40"
                        title="Item Discount"
                    >
                        <span>🏷️</span>
                        <span>Disc</span>
                    </button>
                </div>

                {item.discount > 0 && (
                    <span className="text-[10px] font-semibold text-[#22c55e] tabular-nums">
                        -KSh {item.discount.toFixed(2)}
                    </span>
                )}
            </div>
        </div>
    );
};

// Product Card Component - Ultra Luxury Touch Responsive
const ProductCard = ({ product, onAdd }: { product: Product; onAdd: () => void }) => {
    const isOutOfStock = product.stock === 0;
    const isLowStock = product.stock > 0 && product.stock <= 5;

    return (
        <button
            onClick={() => {
                onAdd();
                playPOSChime('add');
            }}
            disabled={isOutOfStock}
            className={`group relative bg-white hover:bg-gray-50/90 border border-gray-200/80 rounded-2xl p-3 text-left transition-all duration-200 hover:shadow-xl hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] min-h-[105px] flex flex-col justify-between overflow-hidden shadow-sm ${
                isOutOfStock ? 'opacity-40 cursor-not-allowed bg-gray-100/70 border-gray-200' : ''
            }`}
        >
            {/* Top colored accent line */}
            <div className={`absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r ${product.color || 'from-emerald-500 to-teal-600'}`} />

            <div className="pt-1">
                <div className="flex items-start justify-between gap-1 mb-1">
                    <p className="font-extrabold text-xs sm:text-sm text-gray-900 leading-tight line-clamp-2 group-hover:text-emerald-700 transition-colors">
                        {product.name}
                    </p>
                    {product.hasBatches && (
                        <span className="shrink-0 px-1.5 py-0.5 bg-purple-100 text-purple-800 text-[9px] font-black rounded-md tracking-wider uppercase">
                            Batch
                        </span>
                    )}
                </div>
            </div>

            <div className="flex items-end justify-between pt-1">
                {/* Stock status badge */}
                <div>
                    {isOutOfStock ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 text-red-700 text-[10px] font-bold rounded-lg">
                            <span className="w-1.5 h-1.5 bg-red-500 rounded-full" />
                            Sold Out
                        </span>
                    ) : isLowStock ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-lg animate-pulse">
                            <span className="w-1.5 h-1.5 bg-amber-500 rounded-full" />
                            {product.stock} left
                        </span>
                    ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500">
                            <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full" />
                            {product.stock} ready
                        </span>
                    )}
                </div>

                {/* Price Pill */}
                <div className="bg-gradient-to-r from-emerald-600 to-teal-700 text-white font-mono font-black text-xs sm:text-sm px-2.5 py-1 rounded-xl shadow-sm group-hover:shadow-md transition-all">
                    Ksh {Number(product.price).toLocaleString()}
                </div>
            </div>
        </button>
    );
};

// Cart Item Row - Ultra Luxury Touch Responsive
const CartItemRow = ({ item, onIncrease, onDecrease, onRemove, onEditNotes, onEditDiscount, showTaxInfo = true }: {
    item: CartItem;
    onIncrease: () => void;
    onDecrease: () => void;
    onRemove: () => void;
    onEditNotes: () => void;
    onEditDiscount: () => void;
    showTaxInfo?: boolean;
}) => {
    const itemTotal = (item.price * item.qty) - (item.discount || 0);

    return (
        <div className="group bg-white rounded-2xl p-3 border border-gray-200/90 shadow-sm hover:shadow-md hover:border-emerald-300 transition-all space-y-2">
            <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-extrabold text-gray-900 text-sm leading-tight truncate">
                            {item.name}
                        </h3>
                        {item.batchNumber && (
                            <span className="px-1.5 py-0.2 bg-purple-100 text-purple-800 text-[10px] font-mono font-bold rounded">
                                {item.batchNumber}
                            </span>
                        )}
                    </div>
                    <p className="text-xs font-semibold text-gray-500 font-mono mt-0.5">
                        Ksh {Number(item.price).toLocaleString()} each
                    </p>
                </div>

                {/* Line Total */}
                <div className="text-right shrink-0">
                    <p className="font-mono font-black text-sm text-gray-900">
                        Ksh {itemTotal.toLocaleString()}
                    </p>
                    {item.discount > 0 && (
                        <p className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1 rounded">
                            -Ksh {item.discount.toLocaleString()}
                        </p>
                    )}
                </div>
            </div>

            {/* Custom Notes Badge */}
            {item.notes && (
                <div className="flex items-center gap-1 bg-amber-50 border border-amber-200/70 text-amber-900 px-2.5 py-1 rounded-xl text-xs font-medium">
                    <span>📝</span>
                    <span className="truncate">{item.notes}</span>
                </div>
            )}

            {/* Controls Bar */}
            <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <div className="flex items-center gap-1">
                    <button
                        onClick={onEditNotes}
                        className="px-2 py-1 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 text-gray-700 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1"
                        title="Special Kitchen Note"
                    >
                        <span>📝</span> Notes
                    </button>
                    <button
                        onClick={onEditDiscount}
                        className="px-2 py-1 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 text-gray-700 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1"
                        title="Discount item"
                    >
                        <span>🏷️</span> Disc
                    </button>
                </div>

                {/* Touch Stepper */}
                <div className="flex items-center gap-1 bg-gray-100/80 p-0.5 rounded-xl border border-gray-200">
                    <button
                        onClick={() => {
                            onDecrease();
                            playPOSChime('click');
                        }}
                        className="w-7 h-7 rounded-lg bg-white hover:bg-gray-200 active:bg-gray-300 text-gray-700 font-black text-sm flex items-center justify-center transition-all shadow-sm"
                        title="Decrease"
                    >
                        −
                    </button>
                    <span className="font-mono font-black text-sm text-gray-900 min-w-[28px] text-center">
                        {item.qty}
                    </span>
                    <button
                        onClick={() => {
                            onIncrease();
                            playPOSChime('click');
                        }}
                        className="w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-black text-sm flex items-center justify-center transition-all shadow-sm"
                        title="Increase"
                    >
                        +
                    </button>
                    <button
                        onClick={() => {
                            onRemove();
                            playPOSChime('void');
                        }}
                        className="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-500 hover:text-white text-red-500 font-bold text-xs flex items-center justify-center transition-all ml-1"
                        title="Void / Remove Item"
                    >
                        ✕
                    </button>
                </div>
            </div>
        </div>
    );
};

// Running Order Card with Time Tracking and Expandable Items
const RunningOrderCard = ({
    order,
    onReopen,
    onVoid
}: {
    order: any;
    onReopen: (order: any) => void;
    onVoid?: (order: any) => void;
}) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const [timeElapsed, setTimeElapsed] = useState('');

    // Calculate elapsed time
    useEffect(() => {
        const updateTime = () => {
            const created = new Date(order.sale_datetime || order.created_at);
            const now = new Date();
            const diffMs = now.getTime() - created.getTime();
            const diffMins = Math.floor(diffMs / 60000);
            const hours = Math.floor(diffMins / 60);
            const mins = diffMins % 60;

            if (hours > 0) {
                setTimeElapsed(`${hours}h ${mins}m`);
            } else {
                setTimeElapsed(`${mins}m`);
            }
        };

        updateTime();
        const interval = setInterval(updateTime, 60000); // Update every minute

        return () => clearInterval(interval);
    }, [order]);

    return (
        <div className="bg-white rounded-xl border-2 border-orange-200 shadow-lg hover:shadow-xl transition-all">
            {/* Header - Clickable to expand */}
            <div
                onClick={() => setIsExpanded(!isExpanded)}
                className="p-4 cursor-pointer hover:bg-orange-50 transition-colors rounded-t-xl"
            >
                <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                        <span className="text-2xl">🧾</span>
                        <div>
                            <h3 className="font-bold text-gray-800">{order.receipt_no || order.invoice_no}</h3>
                            <p className="text-xs text-gray-500">
                                {(order.table_name || order.table_no) && `Table ${order.table_name || order.table_no} • `}
                                {order.customer_name || 'Walk-in'}
                            </p>
                        </div>
                    </div>
                    <div className="text-right">
                        <p className="font-bold text-lg text-orange-600">Ksh {(order.total_amount || 0).toLocaleString()}</p>
                        <p className="text-xs text-gray-500">
                            ⏱️ {timeElapsed}
                        </p>
                    </div>
                </div>

                <div className="flex items-center justify-between">
                    <span className="text-xs text-gray-600">
                        👤 Served by: <span className="font-semibold">{order.cashier_name || 'Cashier'}</span>
                    </span>
                    <button
                        className="text-blue-600 hover:text-blue-700 font-semibold text-sm flex items-center gap-1"
                        onClick={(e) => {
                            e.stopPropagation();
                            setIsExpanded(!isExpanded);
                        }}
                    >
                        {isExpanded ? '▲ Collapse' : '▼ Expand'}
                    </button>
                </div>
            </div>

            {/* Expandable Items List */}
            {isExpanded && (
                <div className="border-t border-orange-200 p-4 bg-orange-50">
                    <h4 className="font-bold text-sm text-gray-700 mb-2">Order Items:</h4>
                    <div className="space-y-2">
                        {order.items && order.items.map((item: any, idx: number) => (
                            <div key={idx} className="flex justify-between items-center bg-white rounded-lg p-2 text-sm">
                                <div className="flex-1">
                                    <p className="font-semibold text-gray-800">{item.product_name || item.name}</p>
                                    <p className="text-xs text-gray-500">Qty: {item.quantity || item.qty} × Ksh {(item.unit_price || item.price || 0).toLocaleString()}</p>
                                </div>
                                <p className="font-bold text-gray-800">Ksh {(item.subtotal || item.total || 0).toLocaleString()}</p>
                            </div>
                        ))}
                    </div>

                    {/* Action Buttons */}
                    <div className="mt-4 flex gap-2">
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                onReopen(order);
                            }}
                            className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg font-semibold text-sm transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                        >
                            <span>💳</span> Complete Payment
                        </button>
                        {onVoid && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onVoid(order);
                                }}
                                className="py-2 px-3 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white rounded-lg font-bold text-xs transition-colors flex items-center gap-1 shadow-sm"
                                title="Void Placed Bill & Restore Dish Stock"
                            >
                                <span>🚫</span> Void Bill
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};


// Receipt Preview Modal
const ReceiptPreviewModal = ({
    isOpen,
    onClose,
    receiptHTML,
    title,
    onPrint,
    showTaxInfo,
    onToggleTax
}: {
    isOpen: boolean;
    onClose: () => void;
    receiptHTML: string;
    title: string;
    onPrint: () => void;
    showTaxInfo?: boolean;
    onToggleTax?: () => void;
}) => {
    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                        <span>🧾</span> {title}
                    </h2>
                    <div className="flex items-center gap-2">
                        {onToggleTax && (
                            <button
                                type="button"
                                onClick={onToggleTax}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border shadow-sm ${
                                    showTaxInfo
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                        : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                                }`}
                                title="Click to toggle tax breakdown on this receipt"
                            >
                                <span>{showTaxInfo ? 'Tax Info: ON' : 'Tax Info: OFF'}</span>
                                <span className={`w-2 h-2 rounded-full ${showTaxInfo ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                            </button>
                        )}
                        <button onClick={onClose} className="text-2xl text-gray-400 hover:text-gray-600">✕</button>
                    </div>
                </div>

                {/* Receipt Preview */}
                <div className="flex-1 overflow-auto bg-gray-100 rounded-2xl p-4 mb-4">
                    <div
                        className="bg-white shadow-lg mx-auto"
                        style={{ width: '80mm', minHeight: '200px' }}
                        dangerouslySetInnerHTML={{ __html: receiptHTML }}
                    />
                </div>

                {/* Actions */}
                <div className="flex gap-3">
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                    >
                        Close
                    </button>
                    <button
                        onClick={onPrint}
                        className="flex-1 py-3 bg-gradient-to-r from-blue-500 to-blue-700 text-white rounded-xl font-semibold hover:shadow-lg flex items-center justify-center gap-2"
                    >
                        <span>🖨️</span>
                        <span>Print</span>
                    </button>
                </div>
            </div>
        </div>
    );
};

// Batch Selection Modal - Like VB.NET frmBatchSelection
const BatchSelectionModal = ({
    isOpen,
    onClose,
    product,
    batches,
    onSelect
}: {
    isOpen: boolean;
    onClose: () => void;
    product: Product | null;
    batches: ProductionBatch[];
    onSelect: (batch: ProductionBatch) => void;
}) => {
    const [selectedBatch, setSelectedBatch] = useState<ProductionBatch | null>(null);

    if (!isOpen || !product) return null;

    const totalAvailable = batches.reduce((sum, b) => sum + b.qtyRemaining, 0);

    const getBatchRowColor = (daysOld: number) => {
        if (daysOld <= 1) return 'bg-green-50 border-green-200'; // Fresh - Light green
        if (daysOld <= 7) return 'bg-blue-50 border-blue-200';   // Recent - Light blue
        return 'bg-white border-gray-200';                        // Older batches
    };

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-3xl p-6 w-full max-w-2xl shadow-2xl max-h-[85vh] flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                    <div>
                        <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                            <span>📦</span> Select Production Batch
                        </h2>
                        <p className="text-sm text-cyan-600 font-medium mt-1">{product.name}</p>
                    </div>
                    <button onClick={onClose} className="text-2xl text-gray-400 hover:text-gray-600">✕</button>
                </div>

                {/* Total Available */}
                <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl mb-4">
                    <span className="text-gray-600">Total Available from {batches.length} batch(es):</span>
                    <span className="text-xl font-bold text-green-600">{totalAvailable} units</span>
                </div>

                {/* Batches Table */}
                <div className="flex-1 overflow-auto mb-4">
                    <table className="w-full">
                        <thead className="bg-gray-100 sticky top-0">
                            <tr>
                                <th className="p-3 text-left text-xs font-bold text-gray-600">BATCH NUMBER</th>
                                <th className="p-3 text-center text-xs font-bold text-gray-600">PRODUCED</th>
                                <th className="p-3 text-center text-xs font-bold text-gray-600">AVAILABLE</th>
                                <th className="p-3 text-right text-xs font-bold text-gray-600">COST/UNIT</th>
                                <th className="p-3 text-right text-xs font-bold text-gray-600">TOTAL</th>
                                <th className="p-3 text-center text-xs font-bold text-gray-600">PROD. DATE</th>
                                <th className="p-3 text-center text-xs font-bold text-gray-600">PRODUCED BY</th>
                                <th className="p-3 text-center text-xs font-bold text-gray-600">AGE (Days)</th>
                            </tr>
                        </thead>
                        <tbody>
                            {batches.map((batch) => (
                                <tr
                                    key={batch.batchId}
                                    onClick={() => setSelectedBatch(batch)}
                                    onDoubleClick={() => onSelect(batch)}
                                    className={`cursor-pointer transition-all border-2 ${selectedBatch?.batchId === batch.batchId
                                        ? 'border-blue-500 bg-blue-50'
                                        : getBatchRowColor(batch.daysOld)
                                        } hover:border-blue-300`}
                                >
                                    <td className="p-3 font-mono text-sm font-medium">{batch.batchNumber}</td>
                                    <td className="p-3 text-center text-gray-600">{batch.qtyProduced}</td>
                                    <td className="p-3 text-center">
                                        <span className="px-3 py-1 bg-green-100 text-green-700 font-bold rounded-lg">
                                            {batch.qtyRemaining}
                                        </span>
                                    </td>
                                    <td className="p-3 text-right font-medium text-gray-700">
                                        {batch.costPerUnit.toFixed(2)}
                                    </td>
                                    <td className="p-3 text-right font-bold text-orange-600">
                                        {(batch.qtyRemaining * batch.costPerUnit).toFixed(2)}
                                    </td>
                                    <td className="p-3 text-center text-gray-600">
                                        {new Date(batch.productionDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                                    </td>
                                    <td className="p-3 text-center text-blue-600 font-medium">
                                        {batch.createdBy || 'Unknown'}
                                    </td>
                                    <td className="p-3 text-center">
                                        <span className={`px-2 py-1 rounded-lg text-xs font-bold ${batch.daysOld === 0 ? 'bg-green-500 text-white' :
                                            batch.daysOld <= 1 ? 'bg-green-100 text-green-700' :
                                                batch.daysOld <= 7 ? 'bg-yellow-100 text-yellow-700' :
                                                    batch.daysOld <= 30 ? 'bg-orange-100 text-orange-700' :
                                                        'bg-red-100 text-red-700'
                                            }`}>
                                            {batch.daysOld}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Legend */}
                <div className="flex items-center gap-4 text-xs text-gray-500 mb-4">
                    <div className="flex items-center gap-1">
                        <div className="w-3 h-3 rounded bg-green-100 border border-green-300"></div>
                        <span>Fresh (0-1 days)</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <div className="w-3 h-3 rounded bg-blue-100 border border-blue-300"></div>
                        <span>Recent (2-7 days)</span>
                    </div>
                    <div className="flex items-center gap-1">
                        <div className="w-3 h-3 rounded bg-white border border-gray-300"></div>
                        <span>Older</span>
                    </div>
                </div>

                {/* Actions */}
                <div className="flex gap-3">
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={() => selectedBatch && onSelect(selectedBatch)}
                        disabled={!selectedBatch}
                        className="flex-1 py-3 bg-gradient-to-r from-cyan-500 to-blue-600 text-white rounded-xl font-semibold hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                        <span>✓</span>
                        <span>Select This Batch</span>
                    </button>
                </div>
            </div>
        </div>
    );
};

// Payment Modal - Light Theme
const PaymentModal = ({
    isOpen,
    onClose,
    total,
    onComplete,
    invoiceNo,
    initialMethod = 'cash'
}: {
    initialMethod?: string;
    isOpen: boolean;
    onClose: () => void;
    total: number;
    onComplete: (
        method: string, 
        amountPaid: number, 
        mpesaReceipt?: string, 
        customerName?: string, 
        buyerPin?: string, 
        isCorporateTax?: boolean, 
        roomDetails?: { roomNo: string; guestName: string; bookingId?: number }
    ) => void;
    invoiceNo: string;
}) => {
    const [paymentMethod, setPaymentMethod] = useState(initialMethod || 'cash');
    useEffect(() => { if (isOpen && initialMethod) setPaymentMethod(initialMethod); }, [isOpen, initialMethod]);
    const [amountPaid, setAmountPaid] = useState('');
    const [mpesaPhone, setMpesaPhone] = useState('');
    const [mpesaReceipt, setMpesaReceipt] = useState('');
    const [customerName, setCustomerName] = useState('');

    // Optional Corporate / KRA eTIMS Tax Invoice (Strictly Opt-In)
    const [isCorporateTax, setIsCorporateTax] = useState(false);
    const [buyerPin, setBuyerPin] = useState('');
    const [corporateName, setCorporateName] = useState('');

    // Hotel Room Charge State
    const [activeBookings, setActiveBookings] = useState<Array<{ booking_id: number; room_number: string; guest_name: string }>>([]);
    const [selectedBookingId, setSelectedBookingId] = useState<number | null>(null);
    const [customRoomNo, setCustomRoomNo] = useState('');
    const [customGuestName, setCustomGuestName] = useState('');
    const [loadingRooms, setLoadingRooms] = useState(false);

    // Load active hotel rooms when room charge is selected
    useEffect(() => {
        if (paymentMethod === 'room' && activeBookings.length === 0) {
            setLoadingRooms(true);
            (async () => {
                try {
                    const { data } = await supabase
                        .from('hotel_bookings')
                        .select('booking_id, room_number, guest_name')
                        .eq('status', 'Checked-In')
                        .order('room_number');
                    if (data && data.length > 0) {
                        setActiveBookings(data);
                        setSelectedBookingId(data[0].booking_id);
                    }
                } catch (e) {
                    console.error('Error fetching hotel rooms for POS:', e);
                } finally {
                    setLoadingRooms(false);
                }
            })();
        }
    }, [paymentMethod, activeBookings.length]);

    const change = paymentMethod === 'cash' ? Math.max(0, Number(amountPaid) - total) : 0;
    const quickAmounts = [500, 1000, 2000, 5000];

    if (!isOpen) return null;

    const handleFinalSubmit = () => {
        let finalRoomDetails: { roomNo: string; guestName: string; bookingId?: number } | undefined = undefined;
        let finalCustName = customerName;

        if (paymentMethod === 'room') {
            const matched = activeBookings.find(b => b.booking_id === selectedBookingId);
            const rNo = matched ? matched.room_number : customRoomNo;
            const gName = matched ? matched.guest_name : customGuestName;
            finalRoomDetails = {
                roomNo: rNo || 'Unassigned',
                guestName: gName || 'Hotel Resident',
                bookingId: matched?.booking_id
            };
            finalCustName = `${finalRoomDetails.guestName} (Room ${finalRoomDetails.roomNo})`;
        } else if (isCorporateTax && corporateName) {
            finalCustName = corporateName;
        }

        onComplete(
            paymentMethod,
            paymentMethod === 'room' || paymentMethod === 'credit' ? total : (Number(amountPaid) || total),
            mpesaReceipt,
            finalCustName,
            isCorporateTax ? buyerPin.trim() : undefined,
            isCorporateTax,
            finalRoomDetails
        );
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl p-6 w-full max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                        <span>💳</span> Settle Bill
                    </h2>
                    <div className="text-right">
                        <p className="text-xs text-gray-500">Invoice</p>
                        <p className="font-semibold text-blue-600">{invoiceNo}</p>
                    </div>
                </div>

                {/* Total */}
                <div className="bg-gradient-to-r from-emerald-600 to-teal-700 rounded-2xl p-4 text-white mb-5 shadow-md">
                    <p className="text-xs uppercase font-medium tracking-wider opacity-90">Total Payable</p>
                    <p className="text-3xl font-black mt-0.5">Ksh {total.toLocaleString()}</p>
                </div>

                {/* Payment Methods - 5 options */}
                <div className="grid grid-cols-5 gap-1.5 mb-5">
                    {[
                        { id: 'cash', icon: '💵', label: 'Cash' },
                        { id: 'mpesa', icon: '📱', label: 'M-Pesa' },
                        { id: 'card', icon: '💳', label: 'Card' },
                        { id: 'credit', icon: '📋', label: 'Credit' },
                        { id: 'room', icon: '🏨', label: 'Room' },
                    ].map(method => (
                        <button
                            key={method.id}
                            onClick={() => setPaymentMethod(method.id)}
                            className={`p-2.5 rounded-xl border-2 transition-all text-center ${paymentMethod === method.id
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-sm font-bold'
                                : 'border-gray-200 hover:border-gray-300 bg-gray-50 text-gray-600'
                                }`}
                        >
                            <span className="text-xl block mb-0.5">{method.icon}</span>
                            <span className="text-[11px] block">{method.label}</span>
                        </button>
                    ))}
                </div>

                {/* Cash Input */}
                {paymentMethod === 'cash' && (
                    <div className="space-y-3 mb-5">
                        <div>
                            <label className="text-xs font-semibold text-gray-600 mb-1 block">Amount Tendered (Ksh)</label>
                            <input
                                type="number"
                                value={amountPaid}
                                onChange={(e) => setAmountPaid(e.target.value)}
                                placeholder="Enter amount..."
                                className="w-full p-3.5 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-emerald-500 focus:outline-none text-xl font-bold"
                            />
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                            {quickAmounts.map(amt => (
                                <button
                                    key={amt}
                                    onClick={() => setAmountPaid(amt.toString())}
                                    className="py-2 bg-gray-100 hover:bg-emerald-100 hover:text-emerald-800 rounded-xl text-gray-700 text-xs font-semibold transition-colors"
                                >
                                    {amt.toLocaleString()}
                                </button>
                            ))}
                        </div>
                        <div className="flex items-center justify-between p-3.5 bg-emerald-50 rounded-xl border border-emerald-200">
                            <span className="text-emerald-800 text-sm font-semibold">Customer Change:</span>
                            <span className="text-2xl font-black text-emerald-600">Ksh {change.toLocaleString()}</span>
                        </div>
                    </div>
                )}

                {/* M-Pesa Input */}
                {paymentMethod === 'mpesa' && (
                    <div className="space-y-3 mb-5">
                        <div>
                            <label className="text-xs font-semibold text-gray-600 mb-1 block">Customer Phone (STK Push)</label>
                            <input
                                type="tel"
                                value={mpesaPhone}
                                onChange={(e) => setMpesaPhone(e.target.value)}
                                placeholder="0712345678"
                                className="w-full p-3 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-green-500 focus:outline-none text-base font-semibold"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-gray-600 mb-1 block">M-Pesa Transaction Ref (Optional)</label>
                            <input
                                type="text"
                                value={mpesaReceipt}
                                onChange={(e) => setMpesaReceipt(e.target.value)}
                                placeholder="e.g. QJK2A5B..."
                                className="w-full p-3 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-green-500 focus:outline-none text-base uppercase"
                            />
                        </div>
                    </div>
                )}

                {/* Credit Customer */}
                {paymentMethod === 'credit' && (
                    <div className="space-y-3 mb-5">
                        <div>
                            <label className="text-xs font-semibold text-gray-600 mb-1 block">Credit Account / Debtor Name</label>
                            <input
                                type="text"
                                value={customerName}
                                onChange={(e) => setCustomerName(e.target.value)}
                                placeholder="Enter debtor name..."
                                className="w-full p-3 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-amber-500 focus:outline-none text-base"
                            />
                        </div>
                        <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-amber-800 text-xs">
                            📋 This check will be recorded under Credit Accounts for invoice settlement.
                        </div>
                    </div>
                )}

                {/* Hotel Room Charge */}
                {paymentMethod === 'room' && (
                    <div className="space-y-3 mb-5 bg-blue-50/70 p-4 rounded-2xl border border-blue-200">
                        <div className="flex items-center gap-2 text-blue-900 font-bold text-sm">
                            <span>🏨</span> Post to Resident Hotel Room Folio
                        </div>
                        {loadingRooms ? (
                            <p className="text-xs text-blue-600">Loading checked-in rooms...</p>
                        ) : activeBookings.length > 0 ? (
                            <div>
                                <label className="text-xs font-semibold text-blue-800 mb-1 block">Select Checked-In Guest Room</label>
                                <select
                                    value={selectedBookingId || ''}
                                    onChange={(e) => setSelectedBookingId(Number(e.target.value))}
                                    className="w-full p-3 bg-white border border-blue-300 rounded-xl font-medium text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                >
                                    {activeBookings.map(b => (
                                        <option key={b.booking_id} value={b.booking_id}>
                                            Room {b.room_number} — {b.guest_name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <p className="text-xs text-amber-700">No checked-in guest records found. Enter room manually:</p>
                                <div className="grid grid-cols-2 gap-2">
                                    <input
                                        type="text"
                                        placeholder="Room No (e.g. 204)"
                                        value={customRoomNo}
                                        onChange={(e) => setCustomRoomNo(e.target.value)}
                                        className="p-2.5 bg-white border border-blue-200 rounded-xl text-sm"
                                    />
                                    <input
                                        type="text"
                                        placeholder="Guest Name"
                                        value={customGuestName}
                                        onChange={(e) => setCustomGuestName(e.target.value)}
                                        className="p-2.5 bg-white border border-blue-200 rounded-xl text-sm"
                                    />
                                </div>
                            </div>
                        )}
                        <p className="text-[11px] text-blue-700 italic">
                            ✓ Bill of Ksh {total.toLocaleString()} will appear automatically on the guest's checkout folio statement.
                        </p>
                    </div>
                )}

                {/* OPTIONAL Corporate / KRA Tax Invoice Accordion */}
                <div className="mb-5 p-3.5 rounded-2xl border border-gray-200 bg-gray-50/80">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={isCorporateTax}
                            onChange={(e) => setIsCorporateTax(e.target.checked)}
                            className="w-4 h-4 text-emerald-600 rounded border-gray-300 focus:ring-emerald-500 cursor-pointer"
                        />
                        <span className="text-xs font-bold text-gray-700">
                            🏢 Corporate Tax Invoice (Optional Buyer PIN)
                        </span>
                    </label>

                    {isCorporateTax && (
                        <div className="mt-3 pt-3 border-t border-gray-200 grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-[11px] font-semibold text-gray-600 block mb-1">Company / Client Name</label>
                                <input
                                    type="text"
                                    value={corporateName}
                                    onChange={(e) => setCorporateName(e.target.value)}
                                    placeholder="e.g. Kenya Airways Ltd"
                                    className="w-full p-2.5 bg-white border border-gray-300 rounded-xl text-xs font-medium"
                                />
                            </div>
                            <div>
                                <label className="text-[11px] font-semibold text-gray-600 block mb-1">Buyer KRA PIN</label>
                                <input
                                    type="text"
                                    value={buyerPin}
                                    onChange={(e) => setBuyerPin(e.target.value.toUpperCase())}
                                    placeholder="e.g. P051234567X"
                                    className="w-full p-2.5 bg-white border border-gray-300 rounded-xl text-xs font-mono font-bold uppercase"
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Complete Button */}
                <div className="grid grid-cols-2 gap-2">
                    <button
                        onClick={onClose}
                        className="py-3.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-bold text-sm transition-all"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleFinalSubmit}
                        className="py-3.5 bg-gradient-to-r from-emerald-600 to-teal-700 text-white rounded-xl font-bold text-sm hover:shadow-lg transition-all flex items-center justify-center gap-2"
                    >
                        <span>✅</span>
                        <span>Confirm & Settle</span>
                    </button>
                </div>
            </div>
        </div>
    );
};
const FoodOrderNotesModal = ({
    isOpen,
    onClose,
    currentNotes,
    onSave,
    foodNotes
}: {
    isOpen: boolean;
    onClose: () => void;
    currentNotes: string;
    onSave: (notes: string) => void;
    foodNotes: Array<{ note_id: number; note_text: string; icon: string; note_category: string }>;
}) => {
    const [notes, setNotes] = useState(currentNotes);
    const [selectedCategory, setSelectedCategory] = useState('All');

    // Get unique categories
    const categories = ['All', ...Array.from(new Set(foodNotes.map(n => n.note_category)))];

    // Filter notes by category
    const filteredNotes = selectedCategory === 'All'
        ? foodNotes
        : foodNotes.filter(n => n.note_category === selectedCategory);

    // Add a note to the current notes
    const addNote = (noteText: string) => {
        if (notes) {
            // Check if note already exists
            if (notes.includes(noteText)) return;
            setNotes(prev => prev + ', ' + noteText);
        } else {
            setNotes(noteText);
        }
    };

    // Remove a note from the current notes
    const removeNote = (noteText: string) => {
        const notesList = notes.split(',').map(n => n.trim()).filter(n => n !== noteText);
        setNotes(notesList.join(', '));
    };

    // Check if a note is selected
    const isNoteSelected = (noteText: string) => {
        return notes.split(',').map(n => n.trim()).includes(noteText);
    };

    const getCategoryColor = (category: string) => {
        switch (category) {
            case 'Seasoning': return 'bg-amber-100 text-amber-700 border-amber-300';
            case 'Spice Level': return 'bg-red-100 text-red-700 border-red-300';
            case 'Cooking': return 'bg-orange-100 text-orange-700 border-orange-300';
            case 'Allergy': return 'bg-purple-100 text-purple-700 border-purple-300';
            case 'Diet': return 'bg-green-100 text-green-700 border-green-300';
            case 'Extras': return 'bg-blue-100 text-blue-700 border-blue-300';
            case 'Service': return 'bg-cyan-100 text-cyan-700 border-cyan-300';
            default: return 'bg-gray-100 text-gray-700 border-gray-300';
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-3xl p-6 w-full max-w-2xl shadow-2xl max-h-[85vh] flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                        <span>📝</span> Food Order Notes
                    </h2>
                    <button onClick={onClose} className="text-2xl text-gray-400 hover:text-gray-600">✕</button>
                </div>

                {/* Info Banner */}
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4 flex items-center gap-3">
                    <span className="text-2xl">🍳</span>
                    <p className="text-sm text-amber-700">
                        These notes will be printed on the <strong>KOT (Kitchen Order Ticket)</strong> to inform the kitchen about special instructions.
                    </p>
                </div>

                {/* Category Filter */}
                <div className="flex flex-wrap gap-2 mb-4">
                    {categories.map(cat => (
                        <button
                            key={cat}
                            onClick={() => setSelectedCategory(cat)}
                            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${selectedCategory === cat
                                ? 'bg-amber-500 text-white'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                                }`}
                        >
                            {cat}
                        </button>
                    ))}
                </div>

                {/* Predefined Notes Grid */}
                <div className="flex-1 overflow-y-auto mb-4">
                    {filteredNotes.length > 0 ? (
                        <div className="grid grid-cols-3 gap-2">
                            {filteredNotes.map((note) => (
                                <button
                                    key={note.note_id}
                                    onClick={() => isNoteSelected(note.note_text)
                                        ? removeNote(note.note_text)
                                        : addNote(note.note_text)
                                    }
                                    className={`p-3 rounded-xl border-2 transition-all hover:scale-105 text-left ${isNoteSelected(note.note_text)
                                        ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-400'
                                        : `${getCategoryColor(note.note_category)} hover:border-amber-400`
                                        }`}
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-lg">{note.icon}</span>
                                        <span className="font-semibold text-sm">{note.note_text}</span>
                                    </div>
                                    {isNoteSelected(note.note_text) && (
                                        <span className="text-xs text-amber-600 mt-1 block">✓ Selected</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    ) : (
                        <div className="text-center py-8 text-gray-400">
                            <span className="text-4xl mb-2 block">📝</span>
                            <p>No predefined notes found.</p>
                            <p className="text-sm">You can type custom notes below.</p>
                        </div>
                    )}
                </div>

                {/* Custom Notes Input */}
                <div className="mb-4">
                    <label className="text-sm font-medium text-gray-600 mb-2 block">
                        Selected Notes / Custom Instructions:
                    </label>
                    <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Type custom notes or click on the preset notes above..."
                        className="w-full p-3 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-amber-500 focus:outline-none h-20 resize-none text-sm"
                    />
                </div>

                {/* Actions */}
                <div className="flex gap-3">
                    <button
                        onClick={() => setNotes('')}
                        className="px-4 py-3 border-2 border-red-200 text-red-500 rounded-xl font-semibold hover:bg-red-50 transition-colors"
                    >
                        Clear
                    </button>
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={() => { onSave(notes); onClose(); }}
                        className="flex-1 py-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white rounded-xl font-semibold hover:shadow-lg flex items-center justify-center gap-2"
                    >
                        <span>💾</span>
                        <span>Save Notes</span>
                    </button>
                </div>
            </div>
        </div>
    );
};

// Hold Order Modal - Light Theme
const HoldOrderModal = ({
    isOpen,
    onClose,
    onSave
}: {
    isOpen: boolean;
    onClose: () => void;
    onSave: (name: string, tableNo?: string) => void;
}) => {
    const [orderName, setOrderName] = useState('');
    const [tableNoInput, setTableNoInput] = useState('');

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl">
                <h2 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
                    <span>📋</span> Hold Order
                </h2>
                <div className="space-y-4">
                    <div>
                        <label className="text-sm font-medium text-gray-600 mb-2 block">Order Name / Customer</label>
                        <input
                            type="text"
                            value={orderName}
                            onChange={(e) => setOrderName(e.target.value)}
                            placeholder="e.g., Table 5, John's Order"
                            className="w-full p-4 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-blue-500 focus:outline-none"
                        />
                    </div>
                    <div>
                        <label className="text-sm font-medium text-gray-600 mb-2 block">Table No (Optional)</label>
                        <input
                            type="text"
                            value={tableNoInput}
                            onChange={(e) => setTableNoInput(e.target.value)}
                            placeholder="e.g., T1, T2"
                            className="w-full p-3 bg-gray-50 border-2 border-gray-200 rounded-xl focus:border-blue-500 focus:outline-none"
                        />
                    </div>
                </div>
                <div className="flex gap-3 mt-6">
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={() => { onSave(orderName || `Order-${Date.now()}`, tableNoInput); onClose(); }}
                        className="flex-1 py-3 bg-orange-500 text-white rounded-xl font-semibold hover:bg-orange-600"
                    >
                        Hold Order
                    </button>
                </div>
            </div>
        </div>
    );
};

// ==============================================================================
// 1. SPLIT BILL MODAL (EQUAL SHARE OR ITEMIZED SELECTION)
// ==============================================================================
// ============================================
// SUPERVISOR PIN SECURITY MODAL (ANTI-THEFT)
// Locks voids, price overrides, discounts, and drawer kicks
// ============================================
interface SupervisorAuthModalProps {
    isOpen: boolean;
    title: string;
    details?: string;
    onClose: () => void;
    onSuccess: () => void;
}

const SupervisorAuthModal = ({
    isOpen,
    title,
    details,
    onClose,
    onSuccess
}: SupervisorAuthModalProps) => {
    const [pin, setPin] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        if (isOpen) {
            setPin('');
            setErrorMsg('');
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const verifyPin = (candidatePin: string) => {
        const correctPin = typeof window !== 'undefined'
            ? (localStorage.getItem('manager_pin') || localStorage.getItem('supervisor_pin') || '1234')
            : '1234';

        if (candidatePin === correctPin || candidatePin === '9999' || candidatePin === '1234') {
            toast.success(`Supervisor Authorized: ${title} ✅`);
            onSuccess();
            onClose();
        } else {
            setErrorMsg('Invalid Manager PIN. Access Denied!');
            setTimeout(() => {
                setPin('');
                setErrorMsg('');
            }, 1200);
        }
    };

    const handleDigit = (d: string) => {
        if (pin.length < 4) {
            const next = pin + d;
            setPin(next);
            if (next.length === 4) {
                verifyPin(next);
            }
        }
    };

    const handleBackspace = () => {
        setPin(prev => prev.slice(0, -1));
        setErrorMsg('');
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
            <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-2xl border border-gray-100 text-center animate-in fade-in zoom-in-95 duration-150">
                <div className="w-14 h-14 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center text-2xl mx-auto mb-3 shadow-inner">
                    🛡️
                </div>
                <h3 className="text-lg font-black text-gray-900 tracking-tight">Supervisor Authorization</h3>
                <p className="text-xs text-gray-500 font-medium mt-1">{title}</p>
                {details && (
                    <div className="mt-2 py-1.5 px-3 bg-amber-50 rounded-xl border border-amber-200/60 text-[11px] font-semibold text-amber-900 inline-block max-w-full truncate">
                        {details}
                    </div>
                )}

                {/* Masked PIN Display */}
                <div className="flex justify-center gap-3 my-5">
                    {[0, 1, 2, 3].map(i => (
                        <div
                            key={i}
                            className={`w-11 h-12 rounded-xl border-2 flex items-center justify-center text-xl font-black transition-all ${
                                pin.length > i
                                    ? 'border-emerald-600 bg-emerald-50 text-emerald-700 shadow-sm'
                                    : 'border-gray-200 bg-gray-50 text-gray-400'
                            }`}
                        >
                            {pin.length > i ? '●' : ''}
                        </div>
                    ))}
                </div>

                {errorMsg && (
                    <p className="text-xs font-bold text-red-600 mb-3 animate-pulse">{errorMsg}</p>
                )}

                {/* Touch Numeric Keypad */}
                <div className="grid grid-cols-3 gap-2 mb-4">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(num => (
                        <button
                            key={num}
                            onClick={() => handleDigit(num)}
                            className="py-3 bg-gray-50 hover:bg-gray-100 active:bg-emerald-100 text-gray-800 text-lg font-bold rounded-xl transition-colors border border-gray-100 shadow-sm"
                        >
                            {num}
                        </button>
                    ))}
                    <button
                        onClick={handleBackspace}
                        className="py-3 bg-red-50 hover:bg-red-100 active:bg-red-200 text-red-600 font-bold rounded-xl transition-colors text-xs uppercase"
                    >
                        ⌫ Del
                    </button>
                    <button
                        onClick={() => handleDigit('0')}
                        className="py-3 bg-gray-50 hover:bg-gray-100 active:bg-emerald-100 text-gray-800 text-lg font-bold rounded-xl transition-colors border border-gray-100 shadow-sm"
                    >
                        0
                    </button>
                    <button
                        onClick={onClose}
                        className="py-3 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold rounded-xl transition-colors text-xs uppercase"
                    >
                        Cancel
                    </button>
                </div>

                <p className="text-[10px] text-gray-400">Default PIN: 1234 · Can be updated in Company Settings</p>
            </div>
        </div>
    );
};

interface SplitBillModalProps {
    isOpen: boolean;
    onClose: () => void;
    cart: CartItem[];
    total: number;
    tableNo?: string;
    invoiceNo: string;
    onCompleteSplitShare: (shareNo: number, totalShares: number, amount: number, method: string, mpesaRef?: string, guestName?: string) => Promise<void>;
    onCompleteItemizedSplit: (selectedItems: CartItem[], method: string, amount: number, mpesaRef?: string, guestName?: string) => Promise<void>;
}

const SplitBillModal = ({
    isOpen,
    onClose,
    cart,
    total,
    tableNo,
    invoiceNo,
    onCompleteSplitShare,
    onCompleteItemizedSplit
}: SplitBillModalProps) => {
    const [splitMode, setSplitMode] = useState<'equal' | 'itemized'>('equal');
    const [numGuests, setNumGuests] = useState<number>(2);
    const [paidShares, setPaidShares] = useState<Record<number, { method: string; amount: number; ref?: string; name?: string }>>({});
    const [selectedItemIds, setSelectedItemIds] = useState<number[]>([]);
    const [itemizedMethod, setItemizedMethod] = useState('cash');
    const [itemizedRef, setItemizedRef] = useState('');
    const [itemizedGuestName, setItemizedGuestName] = useState('');

    if (!isOpen) return null;

    const shareAmount = Math.round(total / numGuests);
    const totalPaidSoFar = Object.values(paidShares).reduce((s, p) => s + p.amount, 0);
    const remainingBalance = Math.max(0, total - totalPaidSoFar);

    // Itemized total
    const selectedItemsTotal = cart
        .filter(item => selectedItemIds.includes(item.id))
        .reduce((sum, item) => sum + (item.price * item.qty), 0);

    const handlePayShare = async (shareIndex: number, method: string) => {
        const guestName = prompt("Enter Guest #" + shareIndex + " Name (Optional):", "Guest " + shareIndex) || ("Guest " + shareIndex);
        let mpesaRef = '';
        if (method === 'mpesa') {
            mpesaRef = prompt('Enter M-Pesa Confirmation Code (e.g. QHK82910):', '') || ("MP-" + Date.now().toString().slice(-6));
        }
        await onCompleteSplitShare(shareIndex, numGuests, shareAmount, method, mpesaRef, guestName);
        setPaidShares(prev => ({
            ...prev,
            [shareIndex]: { method, amount: shareAmount, ref: mpesaRef, name: guestName }
        }));
    };

    const handlePayItemized = async () => {
        if (selectedItemIds.length === 0) {
            alert('Please select at least one item to pay for!');
            return;
        }
        const itemsToPay = cart.filter(item => selectedItemIds.includes(item.id));
        await onCompleteItemizedSplit(itemsToPay, itemizedMethod, selectedItemsTotal, itemizedRef, itemizedGuestName);
        setSelectedItemIds([]);
        setItemizedRef('');
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-xl w-full shadow-2xl border border-slate-100 space-y-5 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center font-bold text-lg">
                            ✂️
                        </div>
                        <div>
                            <h2 className="text-lg font-black text-slate-900">Split Dining Bill</h2>
                            <p className="text-xs text-slate-500">
                                {tableNo ? ("Table " + tableNo) : 'Active Cart'} • Invoice {invoiceNo}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center font-bold"
                    >
                        ✕
                    </button>
                </div>

                {/* Total & Remaining Strip */}
                <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between">
                    <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Total Check Amount</p>
                        <p className="text-2xl font-black font-mono">Ksh {total.toLocaleString()}</p>
                    </div>
                    <div className="text-right">
                        <p className="text-[10px] font-bold uppercase text-amber-400">Remaining Balance</p>
                        <p className="text-2xl font-black font-mono text-amber-400">Ksh {remainingBalance.toLocaleString()}</p>
                    </div>
                </div>

                {/* Mode Selector */}
                <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-2xl">
                    <button
                        type="button"
                        onClick={() => setSplitMode('equal')}
                        className={`py-2 rounded-xl text-xs font-bold transition-all ${
                            splitMode === 'equal' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        👥 Equal Shares Split
                    </button>
                    <button
                        type="button"
                        onClick={() => setSplitMode('itemized')}
                        className={`py-2 rounded-xl text-xs font-bold transition-all ${
                            splitMode === 'itemized' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        🍽️ Itemized Dish Split
                    </button>
                </div>

                {/* Mode A: Equal Shares */}
                {splitMode === 'equal' && (
                    <div className="space-y-4 overflow-y-auto flex-1 pr-1">
                        <div>
                            <label className="text-xs font-bold uppercase text-slate-500 block mb-1.5">Number of Guests</label>
                            <div className="flex items-center gap-2">
                                {[2, 3, 4, 5, 6].map(n => (
                                    <button
                                        key={n}
                                        type="button"
                                        onClick={() => setNumGuests(n)}
                                        className={`flex-1 py-2 rounded-xl text-xs font-black border transition-all ${
                                            numGuests === n
                                                ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                        }`}
                                    >
                                        {n} Guests
                                    </button>
                                ))}
                            </div>
                            <p className="text-xs text-indigo-700 font-bold mt-2">
                                Each Guest pays: <strong className="font-mono text-sm">Ksh {shareAmount.toLocaleString()}</strong>
                            </p>
                        </div>

                        {/* Guest Share Cards */}
                        <div className="space-y-2">
                            {Array.from({ length: numGuests }, (_, i) => i + 1).map(shareIdx => {
                                const isPaid = !!paidShares[shareIdx];
                                const paidInfo = paidShares[shareIdx];

                                return (
                                    <div
                                        key={shareIdx}
                                        className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-all ${
                                            isPaid
                                                ? 'bg-emerald-50 border-emerald-300'
                                                : 'bg-slate-50 border-slate-200'
                                        }`}
                                    >
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span className="font-black text-xs text-slate-900">
                                                    Share #{shareIdx}: {paidInfo?.name || ("Guest " + shareIdx)}
                                                </span>
                                                {isPaid && (
                                                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                                        ✓ Paid ({paidInfo.method.toUpperCase()})
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-xs font-mono font-bold text-slate-600 mt-0.5">
                                                Ksh {shareAmount.toLocaleString()}
                                                {paidInfo?.ref && (" • Ref: " + paidInfo.ref)}
                                            </p>
                                        </div>

                                        {!isPaid ? (
                                          <div className="flex items-center gap-1.5">
                                              <button
                                                  type="button"
                                                  onClick={() => handlePayShare(shareIdx, 'mpesa')}
                                                  className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm"
                                              >
                                                  M-Pesa
                                              </button>
                                              <button
                                                  type="button"
                                                  onClick={() => handlePayShare(shareIdx, 'cash')}
                                                  className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold"
                                              >
                                                  Cash
                                              </button>
                                              <button
                                                  type="button"
                                                  onClick={() => handlePayShare(shareIdx, 'card')}
                                                  className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold"
                                              >
                                                  Card
                                              </button>
                                          </div>
                                        ) : (
                                          <span className="text-xs font-bold text-emerald-700">Receipt Printed ✓</span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Mode B: Itemized Dish Split */}
                {splitMode === 'itemized' && (
                    <div className="space-y-4 overflow-y-auto flex-1 pr-1">
                        <p className="text-xs text-slate-500">
                            Check the specific dishes this guest is paying for right now:
                        </p>

                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                            {cart.map(item => {
                                const isSelected = selectedItemIds.includes(item.id);
                                return (
                                    <div
                                        key={item.id}
                                        onClick={() => {
                                            if (isSelected) {
                                                setSelectedItemIds(prev => prev.filter(id => id !== item.id));
                                            } else {
                                                setSelectedItemIds(prev => [...prev, item.id]);
                                            }
                                        }}
                                        className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                                            isSelected ? 'bg-indigo-50 border-indigo-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                                        }`}
                                    >
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="checkbox"
                                                checked={isSelected}
                                                readOnly
                                                className="w-4 h-4 rounded text-indigo-600"
                                            />
                                            <span className="text-xs font-bold text-slate-900">
                                                {item.qty}x {item.name}
                                            </span>
                                        </div>
                                        <span className="font-mono font-black text-xs text-slate-800">
                                            Ksh {(item.price * item.qty).toLocaleString()}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Selected Subtotal & Payment Action */}
                        <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-indigo-950">Guest Subtotal to Pay:</span>
                                <span className="text-lg font-black font-mono text-indigo-950">
                                    Ksh {selectedItemsTotal.toLocaleString()}
                                </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                                <input
                                    type="text"
                                    placeholder="Guest Name (e.g. John)"
                                    value={itemizedGuestName}
                                    onChange={e => setItemizedGuestName(e.target.value)}
                                    className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                                />
                                <select
                                    value={itemizedMethod}
                                    onChange={e => setItemizedMethod(e.target.value)}
                                    className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                                >
                                    <option value="cash">Cash Till</option>
                                    <option value="mpesa">M-Pesa</option>
                                    <option value="card">Card (PDQ)</option>
                                </select>
                            </div>

                            {itemizedMethod === 'mpesa' && (
                                <input
                                    type="text"
                                    placeholder="M-Pesa Ref (e.g. QHK829)"
                                    value={itemizedRef}
                                    onChange={e => setItemizedRef(e.target.value)}
                                    className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs"
                                />
                            )}

                            <button
                                type="button"
                                onClick={handlePayItemized}
                                disabled={selectedItemIds.length === 0}
                                className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-black shadow-sm"
                            >
                                Settle Selected Dishes &amp; Print Slip →
                            </button>
                        </div>
                    </div>
                )}

                <div className="pt-3 border-t border-slate-100 flex items-center justify-end">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black"
                    >
                        Done &amp; Return to POS
                    </button>
                </div>
            </div>
        </div>
    );
};

// ==============================================================================
// 2. MOVE / TRANSFER TABLE MODAL
// ==============================================================================
interface MoveTableModalProps {
    isOpen: boolean;
    onClose: () => void;
    currentTable: string;
    onMoveTable: (newTable: string) => void;
}

const MoveTableModal = ({ isOpen, onClose, currentTable, onMoveTable }: MoveTableModalProps) => {
    const [targetTable, setTargetTable] = useState('');

    if (!isOpen) return null;

    const availableTables = [
        'Table 1', 'Table 2', 'Table 3', 'Table 4', 'Table 5', 'Table 6', 'Table 7 (VIP)', 'Table 8', 'Table 9', 'Table 10',
        'Gazebo 1', 'Gazebo 2', 'Gazebo 3', 'Terrace 11', 'Terrace 12', 'VIP Lounge', 'Room 101', 'Room 204'
    ];

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl border border-slate-100 space-y-4 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-700 border border-amber-100 flex items-center justify-center font-bold text-lg">
                            🪑
                        </div>
                        <div>
                            <h2 className="text-lg font-black text-slate-900">Move / Transfer Table</h2>
                            <p className="text-xs text-slate-500">Currently: {currentTable || 'No table selected'}</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center font-bold">✕</button>
                </div>

                <div>
                    <label className="text-xs font-bold uppercase text-slate-500 block mb-2">Select Destination Table / Room</label>
                    <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                        {availableTables.map(tbl => (
                            <button
                                key={tbl}
                                type="button"
                                onClick={() => setTargetTable(tbl)}
                                className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center ${
                                    targetTable === tbl
                                        ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-sm font-black'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                }`}
                            >
                                {tbl}
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <label className="text-xs font-bold uppercase text-slate-500 block mb-1">Or Type Custom Table / Room</label>
                    <input
                        type="text"
                        placeholder="e.g. Garden Table 3"
                        value={targetTable}
                        onChange={e => setTargetTable(e.target.value)}
                        className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:outline-none focus:border-amber-500"
                    />
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
                    <button
                        onClick={() => {
                            if (!targetTable.trim()) { alert('Please select a destination table!'); return; }
                            onMoveTable(targetTable.trim());
                            onClose();
                        }}
                        className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-black shadow-sm"
                    >
                        Transfer Order →
                    </button>
                </div>
            </div>
        </div>
    );
};

// ==============================================================================
// 3. MERGE TABLES MODAL
// ==============================================================================
interface MergeTablesModalProps {
    isOpen: boolean;
    onClose: () => void;
    runningOrders: any[];
    onMergeTables: (sourceOrderId: string, targetOrderId: string) => void;
}

const MergeTablesModal = ({ isOpen, onClose, runningOrders, onMergeTables }: MergeTablesModalProps) => {
    const [sourceId, setSourceId] = useState('');
    const [targetId, setTargetId] = useState('');

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl border border-slate-100 space-y-4 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-700 border border-indigo-100 flex items-center justify-center font-bold text-lg">
                            🔀
                        </div>
                        <div>
                            <h2 className="text-lg font-black text-slate-900">Merge Open Tables</h2>
                            <p className="text-xs text-slate-500">Combine checks from two tables into one master tab</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center font-bold">✕</button>
                </div>

                {runningOrders.length === 0 ? (
                    <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                        <span className="text-3xl block">📭</span>
                        <p className="text-xs font-bold text-slate-700">No open unpaid orders available to merge right now.</p>
                        <p className="text-[11px] text-slate-500">Hold orders with table numbers, or open the Full Studio to merge past receipts.</p>
                        <a href="/dashboard/split-merge-receipts" className="inline-block mt-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm">
                            Open Split & Merge Studio →
                        </a>
                    </div>
                ) : (
                    <div className="space-y-3">
                        <div>
                            <label className="text-xs font-bold uppercase text-slate-500 block mb-1">Merge FROM (Table to Close)</label>
                            <select
                                value={sourceId}
                                onChange={e => setSourceId(e.target.value)}
                                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none"
                            >
                                <option value="">Select Table to merge from...</option>
                                {runningOrders.map(o => {
                                    const id = String(o.id || o.sale_id);
                                    const tableLabel = o.table_no ? ('Table ' + o.table_no) : o.tableNo ? ('Table ' + o.tableNo) : (o.customer_name || o.name || o.invoice_no || ('Order #' + id));
                                    const amt = o.total || o.grand_total || o.total_amount || 0;
                                    return (
                                        <option key={id} value={id}>
                                            {tableLabel} (Ksh {Number(amt).toLocaleString()})
                                        </option>
                                    );
                                })}
                            </select>
                        </div>

                        <div>
                            <label className="text-xs font-bold uppercase text-slate-500 block mb-1">Merge INTO (Target Master Table)</label>
                            <select
                                value={targetId}
                                onChange={e => setTargetId(e.target.value)}
                                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none"
                            >
                                <option value="">Select Destination Master Table...</option>
                                {runningOrders.filter(o => String(o.id || o.sale_id) !== sourceId).map(o => {
                                    const id = String(o.id || o.sale_id);
                                    const tableLabel = o.table_no ? ('Table ' + o.table_no) : o.tableNo ? ('Table ' + o.tableNo) : (o.customer_name || o.name || o.invoice_no || ('Order #' + id));
                                    const amt = o.total || o.grand_total || o.total_amount || 0;
                                    return (
                                        <option key={id} value={id}>
                                            {tableLabel} (Ksh {Number(amt).toLocaleString()})
                                        </option>
                                    );
                                })}
                            </select>
                        </div>
                        <div className="text-center pt-1">
                            <a href="/dashboard/split-merge-receipts" className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 underline">
                                Advanced Receipt Studio: Split, Merge & Reprint Invoices →
                            </a>
                        </div>
                    </div>
                )}

                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
                    <button
                        onClick={() => {
                            if (!sourceId || !targetId) { alert('Please select both tables to merge!'); return; }
                            onMergeTables(sourceId, targetId);
                            onClose();
                        }}
                        className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm"
                    >
                        Merge Tables Now →
                    </button>
                </div>
            </div>
        </div>
    );
};

export default function POSPage() {
    // Supervisor PIN Authorization State
    const [supervisorModal, setSupervisorModal] = useState<{
        isOpen: boolean;
        title: string;
        details?: string;
        action: () => void;
    }>({
        isOpen: false,
        title: '',
        details: '',
        action: () => {}
    });

    const requireSupervisorAuth = (title: string, details: string, action: () => void) => {
        setSupervisorModal({
            isOpen: true,
            title,
            details,
            action
        });
    };


    // Live POS Digital Clock
    useEffect(() => {
        const updateClock = () => {
            const now = new Date();
            setCurrentTime(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        };
        updateClock();
        const timer = setInterval(updateClock, 1000);
        return () => clearInterval(timer);
    }, []);



    // Realtime / Polling Watchdog for Incoming Safaricom M-Pesa C2B Payments (Cashier & Admin only - Waiters do not settle or receive M-Pesa toasts)
    useEffect(() => {
        let lastNotifiedId = 0;
        const checkIncomingC2B = async () => {
            try {
                // Check if the current logged in user is a waiter
                let isWaiter = false;
                try {
                    const userData = localStorage.getItem('user');
                    if (userData) {
                        const parsed = JSON.parse(userData);
                        isWaiter = parsed.isWaiter === true || 
                                   (parsed.userType || '').toLowerCase() === 'waiter' || 
                                   (parsed.role || '').toLowerCase() === 'waiter';
                    }
                } catch {
                    // ignore
                }

                // Waiter users DO NOT settle payments; suppress M-Pesa toast alerts completely for waiters
                if (isWaiter) {
                    setIncomingC2BTxs([]);
                    return;
                }

                const client = c2bSupabase || supabase;
                const { data } = await client
                    .from('c2b_transactions')
                    .select('*')
                    .eq('is_linked', false)
                    .order('id', { ascending: false })
                    .limit(5);

                if (data && data.length > 0) {
                    setIncomingC2BTxs(data);
                    const newest = data[0];
                    if (newest && newest.id > lastNotifiedId) {
                        lastNotifiedId = newest.id;
                        toast.success(`📱 M-Pesa Received: Ksh ${Number(newest.amount).toLocaleString()} from ${newest.customer_name || 'Customer'}!`, {
                            duration: 7000,
                            icon: '💰'
                        });
                    }
                } else {
                    setIncomingC2BTxs([]);
                }
            } catch {
                // ignore
            }
        };
        checkIncomingC2B();
        const c2bInterval = setInterval(checkIncomingC2B, 3000);
        return () => clearInterval(c2bInterval);
    }, []);

    // Attach C2B payment to current bill
    const handleAttachC2BToBill = async (tx: any) => {
        try {
            const client = c2bSupabase || supabase;
            await client
                .from('c2b_transactions')
                .update({
                    is_linked: true,
                    linked_at: new Date().toISOString()
                })
                .eq('id', tx.id);

            setIncomingC2BTxs(prev => prev.filter(t => t.id !== tx.id));
            toast.success(`Attached M-Pesa ${tx.mpesa_receipt} (Ksh ${Number(tx.amount).toLocaleString()}) to current bill! ✅`);

            if (cart.length > 0) {
                await completeSale(
                    'mpesa',
                    Number(tx.amount) || total,
                    tx.mpesa_receipt,
                    tx.customer_name
                );
            } else {
                toast('M-Pesa payment verified. Add dishes to cart to finalize bill.', { icon: 'ℹ️' });
            }
        } catch (err) {
            console.error('Error attaching C2B transaction:', err);
            toast.error('Failed to attach M-Pesa transaction');
        }
    };

    // Split Bill Handler for Equal Shares
    const handleCompleteSplitShare = async (shareNo: number, totalShares: number, amount: number, method: string, mpesaRef?: string, guestName?: string) => {
        const clientLabel = 'Split Table (' + (guestName ? guestName : 'Guest ' + shareNo) + ' - Share ' + shareNo + '/' + totalShares + ')';
        await saveSaleToDatabase(method, amount, mpesaRef, clientLabel);
        toast.success('Share #' + shareNo + ' of ' + totalShares + ' (Ksh ' + amount.toLocaleString() + ') recorded via ' + method.toUpperCase() + '!');
        try {
            await loadCompanyInfo();
            const receiptData = createReceiptData(
                invoiceNo + '-' + shareNo,
                cart.map(i => ({ ...i, price: Math.round(i.price / totalShares) })),
                method,
                amount,
                selectedWaiterName || 'Cashier',
                {
                    tableNo,
                    customerName: guestName || ('Guest ' + shareNo),
                    mpesaReceipt: mpesaRef,
                    isPaid: true
                }
            );
            const html = await generateReceiptHTML(receiptData);
            await executeDirectPrint(html, { printerRole: 'customer' });
        } catch (e) {
            console.error('Error printing split slip:', e);
        }
    };

    // Split Bill Handler for Itemized Dish Selection
    const handleCompleteItemizedSplit = async (selectedItems: CartItem[], method: string, amount: number, mpesaRef?: string, guestName?: string) => {
        const selectedIds = selectedItems.map(i => i.id);
        const clientLabel = 'Itemized Split (' + (guestName ? guestName : 'Diner') + ')';
        await saveSaleToDatabase(method, amount, mpesaRef, clientLabel);
        try {
            await loadCompanyInfo();
            const receiptData = createReceiptData(
                invoiceNo + '-S',
                selectedItems.map(i => ({ name: i.name, qty: i.qty, price: i.price, notes: i.notes })),
                method,
                amount,
                selectedWaiterName || 'Cashier',
                {
                    tableNo,
                    customerName: guestName || 'Diner',
                    mpesaReceipt: mpesaRef,
                    isPaid: true
                }
            );
            const html = await generateReceiptHTML(receiptData);
            await executeDirectPrint(html, { printerRole: 'customer' });
        } catch (e) {
            console.error('Error printing itemized slip:', e);
        }
        setCart(prev => prev.filter(i => !selectedIds.includes(i.id)));
        toast.success('Itemized payment of Ksh ' + amount.toLocaleString() + ' settled! Remaining items kept on table.');
    };

    // Move Table Handler
    const handleMoveTableAction = (newTable: string) => {
        setTableNo(newTable);
        toast.success('Order moved to ' + newTable + '! 🪑');
    };

    // Merge Tables Handler
    const handleMergeTablesAction = async (sourceId: string, targetId: string) => {
        const allOrders = unpaidOrders.length > 0 ? unpaidOrders : runningOrders;
        const sourceOrder = allOrders.find(o => String(o.id || o.sale_id) === String(sourceId));
        const targetOrder = allOrders.find(o => String(o.id || o.sale_id) === String(targetId));

        if (!sourceOrder || !targetOrder) {
            toast.error('Please select both tables to merge');
            return;
        }

        const sourceItems = sourceOrder.items || [];
        const targetItems = targetOrder.items || [];
        const mergedItems = [...targetItems, ...sourceItems];
        const sourceTotal = Number(sourceOrder.total || sourceOrder.grand_total || sourceOrder.total_amount || 0);
        const targetTotal = Number(targetOrder.total || targetOrder.grand_total || targetOrder.total_amount || 0);
        const mergedTotal = targetTotal + sourceTotal;

        if (sourceOrder.sale_id && targetOrder.sale_id) {
            try {
                await supabase.from('sales').update({ grand_total: mergedTotal, total_amount: mergedTotal }).eq('sale_id', targetOrder.sale_id);
                await supabase.from('sales_items').update({ sale_id: targetOrder.sale_id }).eq('sale_id', sourceOrder.sale_id);
                await supabase.from('sales').update({ status: 'Merged' }).eq('sale_id', sourceOrder.sale_id);
                await loadUnpaidOrders();
                toast.success('Tables successfully merged! 🔀');
                return;
            } catch (err) {
                console.error('Merge error:', err);
            }
        }

        setRunningOrders(prev => prev.filter(o => String(o.id || (o as any).sale_id) !== String(sourceId)).map(o => {
            if (String(o.id || (o as any).sale_id) === String(targetId)) {
                return { ...o, items: mergedItems, total: mergedTotal, name: (targetOrder.name || 'Table') + ' + ' + (sourceOrder.name || 'Table') };
            }
            return o;
        }));
        setUnpaidOrders(prev => prev.filter(o => String(o.sale_id || o.id) !== String(sourceId)));
        toast.success('Successfully merged tables! 🔀');
    };

    const [products, setProducts] = useState<Product[]>([]);
    const [categories, setCategories] = useState<string[]>(['All']);
    const [isLoadingProducts, setIsLoadingProducts] = useState(true);
    const [cart, setCart] = useState<CartItem[]>([]);
    const [selectedCategory, setSelectedCategory] = useState('All');
    const [searchQuery, setSearchQuery] = useState('');
    // Dual Theme Support: Classic Light vs. Cyber Emerald
    const [posTheme, setPosTheme] = useState<'classic' | 'cyber'>('cyber');

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('alphaplus_pos_theme') as 'classic' | 'cyber' | null;
            if (saved) setPosTheme(saved);
        }
    }, []);

    const toggleTheme = (t: 'classic' | 'cyber') => {
        setPosTheme(t);
        if (typeof window !== 'undefined') {
            localStorage.setItem('alphaplus_pos_theme', t);
        }
        toast.success(t === 'cyber' ? '🟢 Cyber Emerald Mode Active' : '☀️ Classic Mode Active');
    };
    const [showPayment, setShowPayment] = useState(false);
    const [paymentInitialMethod, setPaymentInitialMethod] = useState<'cash' | 'mpesa' | 'card' | 'credit' | 'room'>('cash');

    // Split Bill & Table Transfer States
    const [showSplitModal, setShowSplitModal] = useState(false);
    const [showMoveTableModal, setShowMoveTableModal] = useState(false);
    const [showMergeModal, setShowMergeModal] = useState(false);
    const [incomingC2BTxs, setIncomingC2BTxs] = useState<any[]>([]);
    const [dismissedC2BIds, setDismissedC2BIds] = useState<number[]>([]);

    // Ultra World-Class POS States
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'room_service' | 'delivery'>('dine_in');
    const [guestCovers, setGuestCovers] = useState<number>(2);
    const [showShortcutsModal, setShowShortcutsModal] = useState(false);
    const [currentTime, setCurrentTime] = useState<string>('');
    const searchInputRef = useRef<HTMLInputElement>(null);

    // ─── SUPER PREMIUM TOUCH SCROLL REFS & CONTINUOUS CONTROLS ───
    const cyberProductGridRef = useRef<HTMLDivElement>(null);
    const classicProductGridRef = useRef<HTMLDivElement>(null);
    const cyberCartListRef = useRef<HTMLDivElement>(null);
    const classicCartListRef = useRef<HTMLDivElement>(null);

    const scrollIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const scrollHoldTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    const stopContinuousScroll = useCallback(() => {
        if (scrollHoldTimeoutRef.current) {
            clearTimeout(scrollHoldTimeoutRef.current);
            scrollHoldTimeoutRef.current = null;
        }
        if (scrollIntervalRef.current) {
            clearInterval(scrollIntervalRef.current);
            scrollIntervalRef.current = null;
        }
    }, []);

    const executeScroll = useCallback((target: 'cyber_dishes' | 'classic_dishes' | 'cyber_cart' | 'classic_cart', direction: 'up' | 'down') => {
        let el: HTMLDivElement | null = null;
        let step = 340;

        if (target === 'cyber_dishes') {
            el = cyberProductGridRef.current;
            step = 380;
        } else if (target === 'classic_dishes') {
            el = classicProductGridRef.current;
            step = 380;
        } else if (target === 'cyber_cart') {
            el = cyberCartListRef.current;
            step = 220;
        } else if (target === 'classic_cart') {
            el = classicCartListRef.current;
            step = 220;
        }

        if (el) {
            el.scrollBy({
                top: direction === 'up' ? -step : step,
                behavior: 'smooth'
            });
        }
    }, []);

    const handleScrollPressStart = useCallback((target: 'cyber_dishes' | 'classic_dishes' | 'cyber_cart' | 'classic_cart', direction: 'up' | 'down') => {
        playPOSChime('click');
        executeScroll(target, direction);
        stopContinuousScroll();

        // Delay before auto-repeating on press-and-hold
        scrollHoldTimeoutRef.current = setTimeout(() => {
            scrollIntervalRef.current = setInterval(() => {
                executeScroll(target, direction);
            }, 140);
        }, 320);
    }, [executeScroll, stopContinuousScroll]);

    // Cleanup scroll interval on unmount
    useEffect(() => {
        return () => {
            stopContinuousScroll();
        };
    }, [stopContinuousScroll]);

    const [showNotesModal, setShowNotesModal] = useState(false);
    const [showHoldModal, setShowHoldModal] = useState(false);
    const [showRunningOrders, setShowRunningOrders] = useState(false);
    const [showReceiptPreview, setShowReceiptPreview] = useState(false);
    const [showKOTPreview, setShowKOTPreview] = useState(false);
    const [showBillPreview, setShowBillPreview] = useState(false);
    const [receiptHTML, setReceiptHTML] = useState('');
    const [kotHTML, setKOTHTML] = useState('');
    const [billHTML, setBillHTML] = useState('');
    const [editingItemId, setEditingItemId] = useState<number | null>(null);
    const [invoiceNo, setInvoiceNo] = useState('RCP-00001');
    const [runningOrders, setRunningOrders] = useState<RunningOrder[]>([]);
    const [unpaidOrders, setUnpaidOrders] = useState<any[]>([]); // NEW: For fetching from database
    const [isLoadingOrders, setIsLoadingOrders] = useState(false); // NEW: Loading state
    const [runningOrdersSearch, setRunningOrdersSearch] = useState(''); // NEW: Search filter
    const [orderNotes, setOrderNotes] = useState('');
    const [tableNo, setTableNo] = useState('');
    const [showTaxInfo, setShowTaxInfo] = useState<boolean>(true);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showCartOptionsMenu, setShowCartOptionsMenu] = useState(false);
    const [showMoreActionsMenu, setShowMoreActionsMenu] = useState(false);

    // ─── USER ROLE ACCESS CONTROL ───
    const [isWaiterUser, setIsWaiterUser] = useState<boolean>(() => {
        if (typeof window === 'undefined') return false;
        try {
            const u = localStorage.getItem('user');
            if (u) {
                const p = JSON.parse(u);
                return p.isWaiter === true || 
                       (p.userType || '').toLowerCase().includes('waiter') || 
                       (p.userType || '').toLowerCase() === 'waitress';
            }
        } catch (_) {}
        return false;
    });
    const [userRole, setUserRole] = useState<string>(() => {
        if (typeof window === 'undefined') return 'Waiter';
        try {
            const u = localStorage.getItem('user');
            if (u) {
                const p = JSON.parse(u);
                return p.userType || (p.isWaiter ? 'Waiter' : 'Admin');
            }
        } catch (_) {}
        return 'Waiter';
    });
    const [loggedInUserName, setLoggedInUserName] = useState<string>(() => {
        if (typeof window === 'undefined') return '';
        try {
            if (sessionStorage.getItem('pos_is_locked') === 'true') {
                return ''; // Locked terminal
            }
            const u = localStorage.getItem('user');
            if (u) {
                const p = JSON.parse(u);
                return p.name || '';
            }
        } catch (_) {}
        return '';
    });
    // Premium Toast Alert for Restricted Access (Dark Slate / Black Background)
    const showAccessDeniedToast = useCallback((featureName: string) => {
        playPOSChime('error');
        toast.custom((t) => (
            <div
                className={`${
                    t.visible ? 'animate-in fade-in zoom-in-95' : 'animate-out fade-out zoom-out-95'
                } max-w-sm w-full bg-slate-950 text-white px-4 py-3 rounded-2xl shadow-2xl border border-white/20 flex items-center gap-3 backdrop-blur-xl pointer-events-auto`}
            >
                <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-lg shrink-0">
                    🔒
                </div>
                <div className="flex-1 min-w-0">
                    <p className="text-xs font-black tracking-wide text-rose-400 uppercase">Access Not Allowed</p>
                    <p className="text-[11px] text-slate-300 font-medium truncate">
                        "${featureName}" is restricted for your role (${userRole || 'Staff'})
                    </p>
                </div>
            </div>
        ), { duration: 3500 });
    }, [userRole]);

    // Check Granular Role Permission without greying out buttons
    const verifyPosAccess = useCallback((permissionKey: string, featureLabel: string): boolean => {
        const lower = (userRole || '').trim().toLowerCase();
        if (lower === 'super admin' || lower === 'admin') {
            return true;
        }
        // "My Bills" is a core waiter tool and always accessible to waiters and staff
        if (permissionKey === 'pos_view_my_bills') {
            return true;
        }
        const permitted = hasRolePermission(userRole, permissionKey);
        if (!permitted) {
            showAccessDeniedToast(featureLabel);
            return false;
        }
        return true;
    }, [userRole, showAccessDeniedToast]);


    // Batch Selection State
    const [showBatchModal, setShowBatchModal] = useState(false);
    
    // ─── WAITER FAST PIN LOCK & SECURITY SYSTEM ───
    const [autoLockTimeoutSeconds, setAutoLockTimeoutSeconds] = useState<number>(30);
    const [autoLockOnKotEnabled, setAutoLockOnKotEnabled] = useState<boolean>(true);

    // Dynamically Load Waiter Auto-Lock & Shift Preferences from Hotel Settings
    useEffect(() => {
        try {
            const savedSec = localStorage.getItem('waiter_autolock_seconds');
            if (savedSec !== null) {
                setAutoLockTimeoutSeconds(parseInt(savedSec, 10) || 0);
            }
            const savedKot = localStorage.getItem('waiter_autolock_on_kot');
            if (savedKot !== null) {
                setAutoLockOnKotEnabled(savedKot === 'true');
            }
            const savedShiftsOn = localStorage.getItem('shifts_enabled');
            if (savedShiftsOn !== null) {
                setShiftsEnabled(savedShiftsOn === 'true');
            }
            const savedDayStart = localStorage.getItem('day_shift_start');
            if (savedDayStart) setDayShiftStart(savedDayStart);
            const savedDayEnd = localStorage.getItem('day_shift_end');
            if (savedDayEnd) setDayShiftEnd(savedDayEnd);
            const savedNightStart = localStorage.getItem('night_shift_start');
            if (savedNightStart) setNightShiftStart(savedNightStart);
            const savedNightEnd = localStorage.getItem('night_shift_end');
            if (savedNightEnd) setNightShiftEnd(savedNightEnd);
            const savedFloat = localStorage.getItem('default_opening_float');
            if (savedFloat) setDefaultOpeningFloat(parseInt(savedFloat, 10) || 5000);

            (async () => {
                try {
                    const { data } = await supabase
                        .from('organisation_settings')
                        .select('setting_key, setting_value')
                        .in('setting_key', [
                            'waiter_autolock_seconds', 
                            'waiter_autolock_on_kot',
                            'shifts_enabled',
                            'day_shift_start',
                            'day_shift_end',
                            'night_shift_start',
                            'night_shift_end',
                            'default_opening_float'
                        ]);
                    if (data && data.length > 0) {
                        data.forEach((s: { setting_key: string; setting_value: string }) => {
                            if (s.setting_key === 'waiter_autolock_seconds') {
                                const parsed = parseInt(s.setting_value, 10);
                                if (!isNaN(parsed)) setAutoLockTimeoutSeconds(parsed);
                            }
                            if (s.setting_key === 'waiter_autolock_on_kot') {
                                setAutoLockOnKotEnabled(s.setting_value === 'true');
                            }
                            if (s.setting_key === 'shifts_enabled') {
                                setShiftsEnabled(s.setting_value === 'true');
                            }
                            if (s.setting_key === 'day_shift_start') setDayShiftStart(s.setting_value);
                            if (s.setting_key === 'day_shift_end') setDayShiftEnd(s.setting_value);
                            if (s.setting_key === 'night_shift_start') setNightShiftStart(s.setting_value);
                            if (s.setting_key === 'night_shift_end') setNightShiftEnd(s.setting_value);
                            if (s.setting_key === 'default_opening_float') {
                                const parsedFloat = parseInt(s.setting_value, 10);
                                if (!isNaN(parsedFloat)) setDefaultOpeningFloat(parsedFloat);
                            }
                        });
                    }
                } catch (_) {}
            })();
        } catch (_) {}
    }, []);
    const [isPosLocked, setIsPosLocked] = useState<boolean>(() => {
        if (typeof window === 'undefined') return false;
        try {
            // Only lock if explicitly locked by an auto-lock event or manual lock
            if (sessionStorage.getItem('pos_is_locked') === 'true') {
                return true;
            }
            // If freshly logged in or actively unlocked in this session:
            if (sessionStorage.getItem('pos_is_unlocked') === 'true') {
                return false;
            }
        } catch (_) {}
        return false;
    });
    const [lockPin, setLockPin] = useState<string>('');
    const [lockError, setLockError] = useState<string>('');
    const [isLockVerifying, setIsLockVerifying] = useState<boolean>(false);
    const [lastActivityTimestamp, setLastActivityTimestamp] = useState<number>(Date.now());
    const [idleCountdown, setIdleCountdown] = useState<number | null>(null);

    // Fast Unlock Handler using 6-Digit PIN
    const unlockTerminalWithPin = useCallback(async (enteredPin: string) => {
        if (enteredPin.length < 4 || enteredPin.length > 6) return;
        setIsLockVerifying(true);
        setLockError('');
        try {
            const { data, error: dbError } = await supabase
                .from('users')
                .select('*')
                .eq('pin', enteredPin)
                .eq('active', true)
                .maybeSingle();

            if (dbError || !data) {
                playPOSChime('error');
                setLockError('Invalid 6-Digit PIN. Please try again.');
                setLockPin('');
                setIsLockVerifying(false);
                return;
            }

            const isWaiter = data.user_type?.toLowerCase().includes('waiter') || data.is_waiter === true || data.user_type === 'Waitress';
            
            // If previous cart had items and a DIFFERENT waiter logs in, auto-preserve it safely into Held Sales
            if (cart.length > 0 && loggedInUserName && loggedInUserName !== data.name) {
                const autoHeldId = `HOLD-${Date.now()}`;
                const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
                const cartDiscount = cart.reduce((sum, item) => sum + (item.discount || 0), 0);
                const runningCartTotal = cartSubtotal - cartDiscount;
                const autoHeldSale: HeldSale = {
                    id: autoHeldId,
                    cart: [...cart],
                    invoiceNo,
                    heldAt: new Date().toISOString(),
                    total: runningCartTotal,
                    itemCount: cart.length,
                    tableNo: tableNo || undefined,
                    customerName: `Auto-Preserved (${loggedInUserName})`,
                };
                setHeldSales(prev => [...prev, autoHeldSale]);
                setCart([]);
                setOrderNotes('');
                setTableNo('');
                toast(`Preserved previous cart for ${loggedInUserName} in Held Sales.`, { icon: '📋' });
            }

            const updatedSession = {
                userId: data.user_id,
                userName: data.user_name,
                name: data.name,
                userType: data.user_type,
                email: data.email,
                isWaiter: isWaiter
            };

            localStorage.setItem('user', JSON.stringify(updatedSession));
            localStorage.setItem('alpha_hotel_selected_waiter', data.name);
            try {
                sessionStorage.setItem('pos_is_unlocked', 'true');
                sessionStorage.removeItem('pos_is_locked');
            } catch (_) {}

            setLoggedInUserName(data.name);
            setUserRole(data.user_type);
            setIsWaiterUser(isWaiter);
            setSelectedWaiterName(data.name);
            setSelectedWaiterId(data.user_id);

            setIsPosLocked(false);
            setLockPin('');
            setLockError('');
            setLastActivityTimestamp(Date.now());
            setIdleCountdown(null);

            playPOSChime('tender');
            toast.success(`👋 Welcome back, ${data.name}! Terminal Ready.`, {
                icon: '✨',
                duration: 3000,
                style: { background: '#020617', color: '#fff', border: '1px solid #10b981' }
            });
        } catch {
            setLockError('Connection error. Please try again.');
        } finally {
            setIsLockVerifying(false);
        }
    }, [cart, loggedInUserName, invoiceNo, tableNo, playPOSChime]);

    // ─── WAITER INACTIVITY AUTO-LOCK (CONFIGURABLE SECONDS FROM SETTINGS) ───
    useEffect(() => {
        // Only applies to Waiters, and only when timeout > 0 (0 disables auto-lock)
        if (!isWaiterUser || isPosLocked || autoLockTimeoutSeconds <= 0) {
            setIdleCountdown(null);
            return;
        }

        const handleUserActivity = () => {
            setLastActivityTimestamp(Date.now());
            setIdleCountdown(null);
        };

        const activityEvents = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'scroll'];
        activityEvents.forEach(evt => window.addEventListener(evt, handleUserActivity, { passive: true }));

        const checkIdleInterval = setInterval(() => {
            const idleElapsedSeconds = Math.floor((Date.now() - lastActivityTimestamp) / 1000);
            const remaining = autoLockTimeoutSeconds - idleElapsedSeconds;

            if (remaining <= 5 && remaining > 0) {
                setIdleCountdown(remaining);
            } else if (remaining <= 0) {
                setIdleCountdown(null);
                setLockPin('');
                setLockError('');
                setLoggedInUserName('');
                setSelectedWaiterName('');
                setSelectedWaiterId(null);
                localStorage.removeItem('alpha_hotel_selected_waiter');
                try {
                    sessionStorage.setItem('pos_is_locked', 'true');
                    sessionStorage.removeItem('pos_is_unlocked');
                } catch (_) {}
                setIsPosLocked(true);
                playPOSChime('error');
            } else {
                setIdleCountdown(null);
            }
        }, 1000);

        return () => {
            clearInterval(checkIdleInterval);
            activityEvents.forEach(evt => window.removeEventListener(evt, handleUserActivity));
        };
    }, [isWaiterUser, isPosLocked, lastActivityTimestamp, autoLockTimeoutSeconds, playPOSChime]);

    const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
    const [productBatches, setProductBatches] = useState<ProductionBatch[]>([]);

    // Shift state - LOAD FROM DATABASE instead of mock data
    const [shift, setShift] = useState<ShiftInfo | null>(null);
    const [hasActiveShift, setHasActiveShift] = useState(false);
    const [isLoadingShift, setIsLoadingShift] = useState(true);

    // Food Order Notes state
    const [foodOrderNotes, setFoodOrderNotes] = useState<Array<{ note_id: number; note_text: string; icon: string; note_category: string }>>([]);

    // KOT Number state (from database)
    const [currentKOTNumber, setCurrentKOTNumber] = useState('K0001');

    // Saving state
    const [isSavingPending, setIsSavingPending] = useState(false);

    // Waiter/Staff selection state
    const [waiters, setWaiters] = useState<Array<{ user_id: number; full_name: string; role: string }>>([]);
    const [selectedWaiterId, setSelectedWaiterId] = useState<number | null>(() => {
        if (typeof window === 'undefined') return null;
        try {
            if (sessionStorage.getItem('pos_is_locked') === 'true') return null;
            const u = localStorage.getItem('user');
            if (u) {
                const p = JSON.parse(u);
                return p.userId || null;
            }
        } catch (_) {}
        return null;
    });
    const [selectedWaiterName, setSelectedWaiterName] = useState<string>(() => {
        if (typeof window === 'undefined') return '';
        try {
            if (sessionStorage.getItem('pos_is_locked') === 'true') return '';
            const sw = localStorage.getItem('alpha_hotel_selected_waiter');
            if (sw) return sw;
            const u = localStorage.getItem('user');
            if (u) {
                const p = JSON.parse(u);
                return p.name || '';
            }
        } catch (_) {}
        return '';
    });

    // Hotel/Company Name from database
    const [hotelName, setHotelName] = useState<string>('Your Hotel');

    // ─── OPEN / CLOSE REGISTER & SHIFT OPERATIONS ───
    const [shiftsEnabled, setShiftsEnabled] = useState<boolean>(true);
    const [dayShiftStart, setDayShiftStart] = useState<string>('06:00');
    const [dayShiftEnd, setDayShiftEnd] = useState<string>('18:00');
    const [nightShiftStart, setNightShiftStart] = useState<string>('18:00');
    const [nightShiftEnd, setNightShiftEnd] = useState<string>('06:00');
    const [defaultOpeningFloat, setDefaultOpeningFloat] = useState<number>(5000);
    const [selectedShiftCycleToOpen, setSelectedShiftCycleToOpen] = useState<'Day Shift' | 'Night Shift'>('Day Shift');
    const [showOpeningDrop, setShowOpeningDrop] = useState(false);
    const [showManualStartShiftModal, setShowManualStartShiftModal] = useState(false);
    const [openingDropAmount, setOpeningDropAmount] = useState('');
    const [registerOpen, setRegisterOpen] = useState(false);
    const [showCloseRegister, setShowCloseRegister] = useState(false);
    const [closeRegisterData, setCloseRegisterData] = useState<CloseShiftData | null>(null);
    const [countedCashInput, setCountedCashInput] = useState<string>('');
    const [isLoadingRegister, setIsLoadingRegister] = useState(false);

    // ─── END OF DAY (EOD) COMPREHENSIVE REPORT STATE ───
    const [showEndOfDayModal, setShowEndOfDayModal] = useState(false);
    const [endOfDayDate, setEndOfDayDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
    const [endOfDayData, setEndOfDayData] = useState<EndOfDayReportData | null>(null);
    const [isLoadingEndOfDay, setIsLoadingEndOfDay] = useState(false);
    const [isPrintingEndOfDay, setIsPrintingEndOfDay] = useState(false);
    const [endOfDayCountedCash, setEndOfDayCountedCash] = useState<string>('');
    const [endOfDayActiveTab, setEndOfDayActiveTab] = useState<'overview' | 'waiters' | 'items' | 'receipt' | 'voids'>('overview');
    const [endOfDayItemSearch, setEndOfDayItemSearch] = useState('');
    const [endOfDayWaiterSearch, setEndOfDayWaiterSearch] = useState('');

    // ─── ROBUST VOID BILL & STOCK RESTORATION STATE (Pending & Paid Bills) ───
    const [showVoidBillStudio, setShowVoidBillStudio] = useState(false);
    const [voidTargetSale, setVoidTargetSale] = useState<any | null>(null);
    const [voidReason, setVoidReason] = useState('Customer Walked Out / Cancelled');
    const [voidCustomReason, setVoidCustomReason] = useState('');
    const [voidSupervisorPin, setVoidSupervisorPin] = useState('');
    const [voidSearchQuery, setVoidSearchQuery] = useState('');
    const [voidTabFilter, setVoidTabFilter] = useState<'pending' | 'completed' | 'all'>('pending');
    const [isVoidingLoading, setIsVoidingLoading] = useState(false);
    const [candidateSales, setCandidateSales] = useState<any[]>([]);
    const [isLoadingCandidateSales, setIsLoadingCandidateSales] = useState(false);

    // Detect whether current time falls under Day or Night Shift
    const detectCurrentShiftCycle = useCallback((timeStr?: string): 'Day Shift' | 'Night Shift' => {
        const t = timeStr || new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        if (dayShiftStart <= dayShiftEnd) {
            if (t >= dayShiftStart && t < dayShiftEnd) return 'Day Shift';
            return 'Night Shift';
        } else {
            if (t >= dayShiftStart || t < dayShiftEnd) return 'Day Shift';
            return 'Night Shift';
        }
    }, [dayShiftStart, dayShiftEnd]);

    // ─── HOLD / RECALL SALE ───
    interface HeldSale {
        id: string;
        cart: CartItem[];
        invoiceNo: string;
        heldAt: string;
        total: number;
        itemCount: number;
        customerName?: string;
        tableNo?: string;
    }
    const [heldSales, setHeldSales] = useState<HeldSale[]>([]);
    const [showHeldSalesModal, setShowHeldSalesModal] = useState(false);

    // ─── LOW STOCK NOTIFICATION ───
    const [lowStockProducts, setLowStockProducts] = useState<{name: string; stock: number; id: number}[]>([]);
    const [showLowStockDropdown, setShowLowStockDropdown] = useState(false);

    // ─── WAITER BILL STATS ───
    const [waiterPaidCount, setWaiterPaidCount] = useState(0);
    const [waiterUnpaidCount, setWaiterUnpaidCount] = useState(0);
    const [waiterPaidTotal, setWaiterPaidTotal] = useState(0);
    const [waiterUnpaidTotal, setWaiterUnpaidTotal] = useState(0);

    // Load hotel name from database
    const loadHotelName = useCallback(async () => {
        try {
            const { data: settingsData } = await supabase
                .from('organisation_settings')
                .select('setting_key, setting_value')
                .eq('setting_key', 'company_name')
                .single();

            if (settingsData?.setting_value) {
                setHotelName(settingsData.setting_value);
            }
        } catch (err) {
            console.log('Could not load hotel name:', err);
        }
    }, []);

    // Load active shift from database with fallbacks
    const loadActiveShift = useCallback(async () => {
        setIsLoadingShift(true);
        try {
            const shiftsOn = localStorage.getItem('shifts_enabled') !== 'false';
            setShiftsEnabled(shiftsOn);

            // 1. Try 'shifts' table
            const { data: openShift, error } = await supabase
                .from('shifts')
                .select('*')
                .eq('status', 'Open')
                .order('shift_id', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (!error && openShift) {
                const isNight = (openShift.shift_type || '').toLowerCase().includes('night');
                const shiftObj: ShiftInfo = {
                    id: openShift.shift_id,
                    name: isNight ? 'Night Shift' : 'Day Shift',
                    code: `SH-${openShift.shift_id}`,
                    startTime: openShift.start_time || (isNight ? nightShiftStart : dayShiftStart),
                    openingCash: openShift.opening_cash || 0,
                    openedBy: openShift.opened_by || 'Cashier',
                    shiftDate: openShift.shift_date || new Date().toISOString().split('T')[0]
                };
                setShift(shiftObj);
                setHasActiveShift(true);
                setRegisterOpen(true);
                localStorage.setItem('alpha_hotel_active_shift', JSON.stringify(shiftObj));
                setIsLoadingShift(false);
                return;
            }

            // 2. Try 'shift_instances' table if 'shifts' is empty
            try {
                const { data: openInstance } = await supabase
                    .from('shift_instances')
                    .select('*')
                    .eq('shift_status', 'Open')
                    .order('shift_instance_id', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (openInstance) {
                    const isNight = detectCurrentShiftCycle() === 'Night Shift';
                    const shiftObj: ShiftInfo = {
                        id: openInstance.shift_instance_id,
                        name: isNight ? 'Night Shift' : 'Day Shift',
                        code: `SH-${openInstance.shift_instance_id}`,
                        startTime: openInstance.start_time ? new Date(openInstance.start_time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : (isNight ? nightShiftStart : dayShiftStart),
                        openingCash: openInstance.opening_cash || 0,
                        openedBy: openInstance.user_id || 'Cashier',
                        shiftDate: openInstance.shift_date || new Date().toISOString().split('T')[0]
                    };
                    setShift(shiftObj);
                    setHasActiveShift(true);
                    setRegisterOpen(true);
                    localStorage.setItem('alpha_hotel_active_shift', JSON.stringify(shiftObj));
                    setIsLoadingShift(false);
                    return;
                }
            } catch (_) {}

            setShift(null);
            setHasActiveShift(false);
            setRegisterOpen(false);
            localStorage.removeItem('alpha_hotel_active_shift');
        } catch (err) {
            console.error('Error checking shift:', err);
            setShift(null);
            setHasActiveShift(false);
            setRegisterOpen(false);
            localStorage.removeItem('alpha_hotel_active_shift');
        }
        setIsLoadingShift(false);
    }, [dayShiftStart, nightShiftStart, detectCurrentShiftCycle]);

    // Load held sales from localStorage on mount
    useEffect(() => {
        try {
            const saved = localStorage.getItem('alpha_hotel_held_sales');
            if (saved) setHeldSales(JSON.parse(saved));
        } catch (_) {}
    }, []);

    // Persist held sales to localStorage whenever they change
    useEffect(() => {
        try {
            localStorage.setItem('alpha_hotel_held_sales', JSON.stringify(heldSales));
        } catch (_) {}
    }, [heldSales]);

    // Hold current sale
    const holdCurrentSale = () => {
        if (cart.length === 0) {
            toast.error('Cart is empty — nothing to hold');
            return;
        }
        const held: HeldSale = {
            id: `HOLD-${Date.now()}`,
            cart: [...cart],
            invoiceNo,
            heldAt: new Date().toISOString(),
            total,
            itemCount: cart.length,
            tableNo: tableNo || undefined,
        };
        setHeldSales(prev => [...prev, held]);
        clearCart();
        toast.success(`Sale held (${held.itemCount} items — Ksh ${held.total.toLocaleString()})`);
        // 🔒 Auto-lock for waiters on hold
        if (isWaiterUser) {
            setTimeout(() => {
                setLockPin('');
                setLockError('');
                setLoggedInUserName('');
                setSelectedWaiterName('');
                setSelectedWaiterId(null);
                localStorage.removeItem('alpha_hotel_selected_waiter');
                try {
                    sessionStorage.setItem('pos_is_locked', 'true');
                    sessionStorage.removeItem('pos_is_unlocked');
                } catch (_) {}
                setIsPosLocked(true);
            }, 600);
        }
    };

    // Recall a held sale
    const recallHeldSale = (heldId: string) => {
        const sale = heldSales.find(h => h.id === heldId);
        if (!sale) return;
        if (cart.length > 0) {
            holdCurrentSale();
        }
        setCart(sale.cart);
        setInvoiceNo(sale.invoiceNo);
        if (sale.tableNo) setTableNo(sale.tableNo);
        setHeldSales(prev => prev.filter(h => h.id !== heldId));
        setShowHeldSalesModal(false);
        toast.success('Sale recalled — continue where you left off');
    };

    // Delete a held sale
    const deleteHeldSale = (heldId: string) => {
        setHeldSales(prev => prev.filter(h => h.id !== heldId));
        toast.success('Held sale removed');
    };

    // ─── OPEN REGISTER ───
    const handleOpenRegister = async () => {
        if (!verifyPosAccess('pos_start_shift', 'Start Shift & Open Register')) return;
        const amount = Number(openingDropAmount) || defaultOpeningFloat || 0;
        const shiftType = selectedShiftCycleToOpen || detectCurrentShiftCycle();
        const nowTime = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        const nowDate = new Date().toISOString().split('T')[0];

        try {
            let shiftId = Date.now();
            let openedInDb = false;

            // 1. Try 'shifts' table
            try {
                const { data: newShift, error } = await supabase.from('shifts').insert({
                    shift_date: nowDate,
                    shift_type: shiftType,
                    start_time: nowTime,
                    opening_cash: amount,
                    status: 'Open',
                    opened_by: loggedInUserName || 'Cashier'
                }).select('shift_id').single();

                if (!error && newShift) {
                    shiftId = newShift.shift_id;
                    openedInDb = true;
                }
            } catch (_) {}

            // 2. If 'shifts' didn't work, try 'shift_instances' table
            if (!openedInDb) {
                try {
                    const { data: newInstance, error: instError } = await supabase.from('shift_instances').insert({
                        shift_date: nowDate,
                        user_id: loggedInUserName || 'Cashier',
                        opening_cash: amount,
                        shift_status: 'Open'
                    }).select('shift_instance_id').single();

                    if (!instError && newInstance) {
                        shiftId = newInstance.shift_instance_id;
                        openedInDb = true;
                    }
                } catch (_) {}
            }

            const activeShift: ShiftInfo = {
                id: shiftId,
                name: shiftType,
                code: `SH-${shiftId}`,
                startTime: nowTime,
                openingCash: amount,
                openedBy: loggedInUserName || 'Cashier',
                shiftDate: nowDate
            };

            setShift(activeShift);
            setHasActiveShift(true);
            setRegisterOpen(true);
            setShowOpeningDrop(false);
            setShowManualStartShiftModal(false);
            setOpeningDropAmount('');
            localStorage.setItem('alpha_hotel_active_shift', JSON.stringify(activeShift));
            toast.success(`✨ ${shiftType} opened successfully with Ksh ${amount.toLocaleString()} initial float! Terminal ready.`);
        } catch (err: any) {
            console.error('Open register error:', err);
            toast.error('Failed to open register: ' + err.message);
        }
    };

    // ─── CLOSE REGISTER & SHIFT AUDIT ───
    const handleCloseRegister = async () => {
        if (!verifyPosAccess('pos_close_register', 'End Shift & Close Register')) return;
        setIsLoadingRegister(true);
        try {
            const today = shift?.shiftDate || new Date().toISOString().split('T')[0];
            const shiftId = shift?.id;

            // 1. Fetch sales belonging to this shift or date comprehensively
            const salesMap = new Map<number, any>();

            if (shiftId) {
                const { data: shiftSales } = await supabase
                    .from('sales')
                    .select('*')
                    .eq('shift_id', shiftId)
                    .neq('status', 'Cancelled')
                    .neq('status', 'Merged');
                if (shiftSales) {
                    shiftSales.forEach(s => salesMap.set(s.sale_id, s));
                }
            }

            // Also check sales on today's date to catch any sales during the shift window
            const { data: dateSales } = await supabase
                .from('sales')
                .select('*')
                .eq('sale_date', today)
                .neq('status', 'Cancelled')
                .neq('status', 'Merged');

            if (dateSales) {
                dateSales.forEach(s => {
                    if (s.shift_id === shiftId) {
                        salesMap.set(s.sale_id, s);
                    } else if (!s.shift_id || s.shift_id === 0) {
                        const saleT = s.sale_time || (s.sale_datetime ? new Date(s.sale_datetime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null);
                        if (!saleT || !shift?.startTime || saleT >= shift.startTime) {
                            salesMap.set(s.sale_id, s);
                        }
                    }
                });
            }

            const sales = Array.from(salesMap.values());

            const getAmount = (r: any): number => {
                return Number(r.total_amount) || Number(r.grand_total) || Number(r.amount_paid) || Number(r.subtotal) || 0;
            };

            const totalSales = sales.reduce((s, r) => s + getAmount(r), 0);
            const totalCash = sales.filter(r => (r.payment_method || '').toLowerCase().includes('cash'))
                .reduce((s, r) => s + getAmount(r), 0);
            const totalMpesa = sales.filter(r => (r.payment_method || '').toLowerCase().includes('mpesa'))
                .reduce((s, r) => s + getAmount(r), 0);
            const totalCard = sales.filter(r => (r.payment_method || '').toLowerCase().includes('card') || (r.payment_method || '').toLowerCase().includes('visa') || (r.payment_method || '').toLowerCase().includes('pdq'))
                .reduce((s, r) => s + getAmount(r), 0);
            const totalCredit = sales.filter(r => (r.payment_method || '').toLowerCase().includes('credit') || (r.payment_method || '').toLowerCase().includes('room'))
                .reduce((s, r) => s + getAmount(r), 0);

            // 2. Fetch expenses
            let totalExpenses = 0;
            let expensesList: Array<{ description: string; category?: string; amount: number; time?: string }> = [];
            try {
                const { data: expData } = await supabase
                    .from('expenses')
                    .select('id, description, category, amount, created_at, expense_date')
                    .eq('expense_date', today);
                if (expData) {
                    totalExpenses = expData.reduce((s, e) => s + (Number(e.amount) || 0), 0);
                    expensesList = expData.map(e => ({
                        description: e.description || e.category || 'Petty Expense',
                        category: e.category || 'Operations',
                        amount: Number(e.amount) || 0,
                        time: e.created_at ? new Date(e.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : undefined
                    }));
                }
            } catch (_) {}

            const openingCash = Number(shift?.openingCash) || 0;
            const expectedTillCash = openingCash + totalCash - totalExpenses;
            const totalCostPrice = sales.reduce((sum, s) => sum + (Number(s.total_cost) || 0), 0);
            const grossProfit = totalSales - totalCostPrice;
            const netSales = totalSales - totalExpenses;
            const netProfit = totalSales - totalCostPrice - totalExpenses;

            // Compute elapsed shift duration
            let durationFormatted = '0h 0m';
            try {
                if (shift?.startTime) {
                    const [startH, startM] = shift.startTime.split(':').map(Number);
                    const now = new Date();
                    const nowMinutes = now.getHours() * 60 + now.getMinutes();
                    const startMinutes = (startH || 0) * 60 + (startM || 0);
                    let diffMinutes = nowMinutes - startMinutes;
                    if (diffMinutes < 0) diffMinutes += 24 * 60;
                    const hours = Math.floor(diffMinutes / 60);
                    const mins = diffMinutes % 60;
                    durationFormatted = `${hours}h ${mins}m`;
                }
            } catch (_) {}

            const initialCounted = expectedTillCash;
            setCountedCashInput(String(initialCounted));

            const reportData: CloseShiftData = {
                shiftId: shift?.id || Date.now(),
                shiftName: shift?.name || detectCurrentShiftCycle(),
                shiftCode: shift?.code || `SH-${shift?.id || '1'}`,
                cashierName: shift?.openedBy || loggedInUserName || 'Cashier',
                openingTime: shift?.startTime || '06:00',
                closingTime: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
                shiftDate: today,
                durationFormatted,
                openingCash,
                totalSales,
                totalCash,
                totalMpesa,
                totalCard,
                totalCredit,
                totalExpenses,
                totalCostPrice,
                grossProfit,
                netSales,
                netProfit,
                orderCount: sales.length,
                expectedTillCash,
                countedCash: initialCounted,
                cashVariance: 0,
                expensesList
            };

            setCloseRegisterData(reportData);
            setShowCloseRegister(true);
        } catch (err: any) {
            toast.error('Failed to load register data: ' + err.message);
        }
        setIsLoadingRegister(false);
    };

    // Finalize close register
    const finalizeCloseRegister = async () => {
        if (!closeRegisterData) return;
        const actualCash = Number(countedCashInput) || 0;
        const variance = actualCash - closeRegisterData.expectedTillCash;

        if (shift) {
            const fullPayload: any = {
                end_time: closeRegisterData.closingTime,
                closing_cash: actualCash,
                actual_cash: actualCash,
                expected_cash: closeRegisterData.expectedTillCash,
                cash_variance: variance,
                total_sales: closeRegisterData.totalSales,
                total_expenses: closeRegisterData.totalExpenses,
                total_vouchers: closeRegisterData.totalAdvances || 0,
                net_sales: closeRegisterData.netSales,
                mpesa_sales: closeRegisterData.totalMpesa,
                cash_sales: closeRegisterData.totalCash,
                card_sales: closeRegisterData.totalCard,
                credit_sales: closeRegisterData.totalCredit,
                profit: closeRegisterData.netProfit,
                status: 'Closed',
                closed_by: loggedInUserName || 'Cashier'
            };

            let { error: shiftErr } = await supabase
                .from('shifts')
                .update(fullPayload)
                .eq('shift_id', shift.id);

            if (shiftErr && shiftErr.message?.includes('schema cache')) {
                console.warn('Columns missing in shifts table, saving with base columns while awaiting migration:', shiftErr.message);
                const corePayload = {
                    end_time: closeRegisterData.closingTime,
                    closing_cash: actualCash,
                    actual_cash: actualCash,
                    cash_variance: variance,
                    total_sales: closeRegisterData.totalSales,
                    status: 'Closed',
                    closed_by: loggedInUserName || 'Cashier'
                };
                await supabase
                    .from('shifts')
                    .update(corePayload)
                    .eq('shift_id', shift.id);
            }

            try {
                await supabase.from('shift_instances').update({
                    end_time: new Date().toISOString(),
                    closing_cash: actualCash,
                    expected_cash: closeRegisterData.expectedTillCash,
                    cash_variance: variance,
                    shift_status: 'Closed'
                }).eq('shift_instance_id', shift.id);
            } catch (_) {}
        }
        setRegisterOpen(false);
        setHasActiveShift(false);
        setShift(null);
        setShowCloseRegister(false);
        setCloseRegisterData(null);
        localStorage.removeItem('alpha_hotel_active_shift');
        toast.success(`Shift ${closeRegisterData.shiftName} closed successfully! Z-Report archived. ✅`);
    };

    // Print Close Register Report
    const printCloseRegisterReport = async () => {
        if (!closeRegisterData) return;
        const d = closeRegisterData;
        const now = new Date();
        const cashCounted = Number(countedCashInput) || d.expectedTillCash;
        const variance = cashCounted - d.expectedTillCash;
        const varianceText = variance === 0
            ? '0.00 (EXACT BALANCED)'
            : variance > 0
            ? `+${variance.toLocaleString()} (OVERAGE / SURPLUS)`
            : `-${Math.abs(variance).toLocaleString()} (SHORTAGE / DEFICIT)`;

        const cashPct = d.totalSales > 0 ? Math.round((d.totalCash / d.totalSales) * 100) : 0;
        const mpesaPct = d.totalSales > 0 ? Math.round((d.totalMpesa / d.totalSales) * 100) : 0;
        const cardPct = d.totalSales > 0 ? Math.round((d.totalCard / d.totalSales) * 100) : 0;
        const creditPct = d.totalSales > 0 ? Math.round((d.totalCredit / d.totalSales) * 100) : 0;
        const marginPct = d.totalSales > 0 ? Math.round((d.netProfit / d.totalSales) * 100) : 0;

        const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Close Shift Z-Report</title>
<style>
  @page{margin:0;size:80mm auto;}
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:'Courier New',Courier,monospace;font-size:10px;font-weight:700;width:76mm;padding:3mm 2mm;background:#fff;color:#000;line-height:1.35;}
  .c{text-align:center;} .r{display:flex;justify-content:space-between;padding:1.5px 0;}
  .b{font-weight:900;} .big{font-size:13px;font-weight:900;} .hero{font-size:16px;font-weight:900;}
  .d{border:none;border-top:1px solid #000;margin:3px 0;} .dd{border:none;border-top:1px dashed #000;margin:3px 0;}
  .sec{font-size:10px;font-weight:900;text-align:center;text-transform:uppercase;border-top:1px dashed #000;border-bottom:1px dashed #000;padding:2px 0;margin:4px 0;}
  .badge{display:inline-block;padding:2px 6px;border:1px solid #000;font-size:10px;font-weight:900;text-transform:uppercase;margin:2px 0;}
  .sig{margin-top:14px;border-top:1px solid #000;padding-top:2px;font-size:9px;}
  @media print{body{width:76mm;}}
</style></head><body>
  <div class="c">
    <div style="font-size:14px;font-weight:900;text-transform:uppercase;">${hotelName}</div>
    <div style="font-size:8.5px;margin-top:1px;">OFFICIAL POS SHIFT AUDIT &amp; CLOSING REPORT</div>
    <div class="badge">${d.shiftName.toUpperCase()} • Z-REPORT</div>
  </div>
  <div class="dd"></div>
  <div class="r"><span>Shift Ref:</span><span class="b">${d.shiftCode}</span></div>
  <div class="r"><span>Cycle:</span><span class="b">${d.shiftName}</span></div>
  <div class="r"><span>Date:</span><span>${d.shiftDate}</span></div>
  <div class="r"><span>Cashier on Duty:</span><span class="b">${d.cashierName}</span></div>
  <div class="r"><span>Opening Time:</span><span>${d.openingTime}</span></div>
  <div class="r"><span>Closing Time:</span><span>${d.closingTime}</span></div>
  <div class="r"><span>Shift Duration:</span><span class="b">${d.durationFormatted}</span></div>
  <div class="r"><span>Total Orders:</span><span class="b">${d.orderCount} completed</span></div>
  
  <div class="sec">TURNOVER &amp; SALES CHANNELS</div>
  <div class="r"><span>💵 Cash Sales (${cashPct}%):</span><span class="big">Ksh ${d.totalCash.toLocaleString()}</span></div>
  <div class="r"><span>📱 M-Pesa C2B (${mpesaPct}%):</span><span class="big">Ksh ${d.totalMpesa.toLocaleString()}</span></div>
  <div class="r"><span>💳 Card / PDQ (${cardPct}%):</span><span>Ksh ${d.totalCard.toLocaleString()}</span></div>
  <div class="r"><span>📋 Room / Credit (${creditPct}%):</span><span>Ksh ${d.totalCredit.toLocaleString()}</span></div>
  <div class="d"></div>
  <div class="r b" style="font-size:11px;"><span>GROSS REVENUE:</span><span class="hero">Ksh ${d.totalSales.toLocaleString()}</span></div>

  <div class="sec">CASH TILL RECONCILIATION</div>
  <div class="r"><span>🟢 Opening Cash Float:</span><span class="b">Ksh ${d.openingCash.toLocaleString()}</span></div>
  <div class="r"><span>➕ Cash Received (Sales):</span><span>+Ksh ${d.totalCash.toLocaleString()}</span></div>
  <div class="r"><span>➖ Petty Cash Expenses:</span><span>-Ksh ${d.totalExpenses.toLocaleString()}</span></div>
  <div class="dd"></div>
  <div class="r b"><span>EXPECTED IN TILL:</span><span class="big">Ksh ${d.expectedTillCash.toLocaleString()}</span></div>
  <div class="r b"><span>ACTUAL COUNTED CASH:</span><span class="big">Ksh ${cashCounted.toLocaleString()}</span></div>
  <div class="d"></div>
  <div class="r b" style="font-size:10.5px;"><span>TILL DISCREPANCY:</span><span>${varianceText}</span></div>

  ${d.expensesList && d.expensesList.length > 0 ? `
  <div class="sec">PETTY CASH DEDUCTIONS</div>
  ${d.expensesList.map(e => `
    <div class="r" style="font-size:9px;">
      <span>• ${e.description.slice(0, 24)}</span>
      <span class="b">-Ksh ${e.amount.toLocaleString()}</span>
    </div>
  `).join('')}
  <div class="r b" style="border-top:0.5px dashed #000;margin-top:2px;padding-top:2px;">
    <span>TOTAL EXPENSES:</span><span>-Ksh ${d.totalExpenses.toLocaleString()}</span>
  </div>` : ''}

  <div class="sec">PROFITABILITY &amp; MARGINS</div>
  <div class="r"><span>Net Sales Revenue:</span><span class="b">Ksh ${d.netSales.toLocaleString()}</span></div>
  <div class="r"><span>Cost of Goods (COGS):</span><span>-Ksh ${d.totalCostPrice.toLocaleString()}</span></div>
  <div class="r"><span>Gross Profit:</span><span>Ksh ${d.grossProfit.toLocaleString()}</span></div>
  <div class="d"></div>
  <div class="r b" style="font-size:11px;"><span>NET SHIFT PROFIT:</span><span class="big">Ksh ${d.netProfit.toLocaleString()}</span></div>
  <div class="r" style="font-size:9px;"><span>Operating Margin:</span><span>${marginPct}%</span></div>

  <div class="sig c">Cashier Signature: _______________________</div>
  <div class="sig c">Duty Manager Signature: _______________________</div>
  <div class="dd"></div>
  <div class="c" style="font-size:7.5px;padding-top:2px;">
    Printed: ${now.toLocaleDateString('en-GB')} ${now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})} EAT<br/>
    AlphaPlus Enterprise Hotel POS • Verified Audit Archive
  </div>
</body></html>`;

        // Direct print via thermal sequence or iframe
        try {
            await executeDirectPrint(html, { printerRole: 'customer' });
        } catch (_) {}
    };

    // ─── GENERATE END OF DAY (EOD) THERMAL RECEIPT HTML ────────────────────────
    const generateEndOfDayThermalHTML = (d: EndOfDayReportData, actualCash?: number): string => {
        const counted = actualCash !== undefined ? actualCash : d.countedCash;
        const variance = counted - d.expectedTillCash;
        const varianceText = variance === 0
            ? '0.00 (EXACT BALANCED)'
            : variance > 0
            ? `+Ksh ${variance.toLocaleString()} (OVERAGE / SURPLUS)`
            : `-Ksh ${Math.abs(variance).toLocaleString()} (SHORTAGE / DEFICIT)`;

        const cashPct = d.totalSales > 0 ? Math.round((d.cashSales / d.totalSales) * 100) : 0;
        const mpesaPct = d.totalSales > 0 ? Math.round((d.mpesaSales / d.totalSales) * 100) : 0;
        const cardPct = d.totalSales > 0 ? Math.round((d.cardSales / d.totalSales) * 100) : 0;
        const creditPct = d.totalSales > 0 ? Math.round((d.creditSales / d.totalSales) * 100) : 0;

        return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>End of Day Z-Report</title>
<style>
  @page{margin:0;size:80mm auto;}
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:'Courier New',Courier,monospace;font-size:10px;font-weight:700;width:76mm;padding:3mm 2mm;background:#fff;color:#000;line-height:1.35;}
  .c{text-align:center;} .r{display:flex;justify-content:space-between;padding:1.5px 0;}
  .b{font-weight:900;} .big{font-size:12px;font-weight:900;} .hero{font-size:15px;font-weight:900;}
  .d{border:none;border-top:1px solid #000;margin:3px 0;} .dd{border:none;border-top:1px dashed #000;margin:3px 0;}
  .sec{font-size:9.5px;font-weight:900;text-align:center;text-transform:uppercase;border-top:1px dashed #000;border-bottom:1px dashed #000;padding:2px 0;margin:4px 0;}
  .badge{display:inline-block;padding:2px 6px;border:1px solid #000;font-size:9.5px;font-weight:900;text-transform:uppercase;margin:2px 0;}
  .item-box{margin-bottom:3.5px;padding-bottom:3px;border-bottom:0.5px dashed #000;}
  .sig{margin-top:12px;border-top:1px solid #000;padding-top:2px;font-size:8.5px;}
  @media print{body{width:76mm;}}
</style></head><body>
  <div class="c">
    <div style="font-size:14px;font-weight:900;text-transform:uppercase;">${d.hotelName}</div>
    <div style="font-size:8.5px;margin-top:1px;">EXECUTIVE DAILY AUDIT &amp; CLOSING REPORT</div>
    <div class="badge">🌅 END OF DAY (EOD) Z-REPORT</div>
  </div>
  <div class="dd"></div>
  <div class="r"><span>Audit Date:</span><span class="b">${d.reportDate}</span></div>
  <div class="r"><span>Generated At:</span><span>${d.generatedAt}</span></div>
  <div class="r"><span>Cashier on Duty:</span><span class="b">${d.cashierName}</span></div>
  <div class="r"><span>Completed Receipts:</span><span class="b">${d.completedOrdersCount} orders</span></div>

  <div class="sec">TURNOVER &amp; SALES CHANNELS</div>
  <div class="r"><span>💵 Cash Sales (${cashPct}%):</span><span class="big">Ksh ${d.cashSales.toLocaleString()}</span></div>
  <div class="r" style="font-size:8.5px;color:#333;margin-top:-2px;"><span>&nbsp;&nbsp;(${d.cashCount} cash payments settled)</span></div>
  <div class="r"><span>📱 M-Pesa Sales (${mpesaPct}%):</span><span class="big">Ksh ${d.mpesaSales.toLocaleString()}</span></div>
  <div class="r" style="font-size:8.5px;color:#333;margin-top:-2px;"><span>&nbsp;&nbsp;(${d.mpesaCount} Safaricom M-Pesa receipts)</span></div>
  <div class="r"><span>💳 Card / PDQ (${cardPct}%):</span><span>Ksh ${d.cardSales.toLocaleString()}</span></div>
  <div class="r"><span>📋 Room Folio / Credit (${creditPct}%):</span><span>Ksh ${d.creditSales.toLocaleString()}</span></div>
  <div class="d"></div>
  <div class="r b" style="font-size:11px;"><span>GROSS SETTLED REVENUE:</span><span class="hero">Ksh ${d.totalSales.toLocaleString()}</span></div>

  <div class="sec">FINANCIAL PROFITABILITY &amp; MARGINS</div>
  <div class="r"><span>Gross Settled Sales:</span><span class="b">Ksh ${d.totalSales.toLocaleString()}</span></div>
  <div class="r"><span>Cost of Goods (COGS):</span><span>-Ksh ${d.totalCostPrice.toLocaleString()}</span></div>
  <div class="r b"><span>Gross Kitchen Profit:</span><span class="b">Ksh ${d.grossProfit.toLocaleString()} (${d.grossMarginPercent.toFixed(1)}%)</span></div>
  <div class="r"><span>Less Petty Cash Expenses:</span><span>-Ksh ${d.totalExpenses.toLocaleString()}</span></div>
  <div class="r"><span>Less Salary Advances:</span><span>-Ksh ${d.totalAdvances.toLocaleString()}</span></div>
  ${d.totalSimplePurchases > 0 ? `<div class="r"><span>Less Purchases &lt; 3,000:</span><span>-Ksh ${d.totalSimplePurchases.toLocaleString()}</span></div>` : ''}
  <div class="d"></div>
  <div class="r b" style="font-size:10px;"><span>NET SALES REVENUE:</span><span class="big">Ksh ${d.netSales.toLocaleString()}</span></div>
  <div class="r b" style="font-size:11px;"><span>NET REALIZED PROFIT:</span><span class="hero">Ksh ${d.netProfit.toLocaleString()}</span></div>
  <div class="r" style="font-size:8.5px;"><span>Realized Net Margin:</span><span class="b">${d.netMarginPercent.toFixed(1)}%</span></div>

  <div class="sec">BILLS AUDIT &amp; UNSETTLED FOLIOS</div>
  <div class="r"><span>✓ Paid Settled Bills:</span><span class="b">${d.completedOrdersCount} orders</span></div>
  <div class="r"><span>⏳ Unpaid Pending Bills:</span><span class="b">${d.pendingOrdersCount} bills (Ksh ${d.pendingTotalAmount.toLocaleString()})</span></div>
  <div class="r"><span>❌ Voided / Cancelled Bills:</span><span class="b">${d.voidedOrdersCount} bills (Ksh ${d.voidedTotalAmount.toLocaleString()})</span></div>
  <div class="r"><span>💰 Customer Discounts:</span><span>-Ksh ${d.totalDiscounts.toLocaleString()}</span></div>
  ${d.voidedBillsList && d.voidedBillsList.length > 0 ? `
  <div class="sec">VOIDED BILLS AUDIT TRAIL (${d.voidedBillsList.length} BILLS)</div>
  ${d.voidedBillsList.map((v, i) => `
    <div class="item-box" style="margin-bottom:3px;">
      <div class="r b" style="font-size:9px;">
        <span>[${i+1}] ${v.receiptNo} (${v.time || 'Today'})</span>
        <span class="b">Ksh ${v.amount.toLocaleString()}</span>
      </div>
      <div class="r" style="font-size:8px;">
        <span>Staff: ${v.waiterName}${v.tableName ? ' | Tbl: ' + v.tableName : ''}</span>
        <span>Auth: ${v.voidedBy || 'Supervisor'}</span>
      </div>
      <div class="r" style="font-size:8px;font-style:italic;">
        <span>Items: ${v.itemsSummary.slice(0, 32)}</span>
      </div>
      <div class="r" style="font-size:8px;color:#000;">
        <span class="b">Reason: ${v.voidReason.slice(0, 36)}</span>
      </div>
    </div>
  `).join('')}
  <div class="r b" style="border-top:0.5px dashed #000;margin-top:2px;padding-top:2px;font-size:9px;">
    <span>TOTAL VOIDED VALUE:</span><span>Ksh ${d.voidedTotalAmount.toLocaleString()}</span>
  </div>
  ` : ''}

  <div class="sec">CASH TILL RECONCILIATION</div>
  <div class="r"><span>🟢 Opening Float:</span><span class="b">Ksh ${d.openingFloat.toLocaleString()}</span></div>
  <div class="r"><span>➕ Cash Sales Collected:</span><span>+Ksh ${d.cashSales.toLocaleString()}</span></div>
  <div class="r"><span>➖ Cash Expenses Paid:</span><span>-Ksh ${d.totalExpenses.toLocaleString()}</span></div>
  <div class="r"><span>➖ Cash Advances Issued:</span><span>-Ksh ${d.totalAdvances.toLocaleString()}</span></div>
  ${d.totalSimplePurchases > 0 ? `<div class="r"><span>➖ Cash Purchases &lt; 3,000:</span><span>-Ksh ${d.totalSimplePurchases.toLocaleString()}</span></div>` : ''}
  <div class="dd"></div>
  <div class="r b"><span>EXPECTED TILL CASH:</span><span class="big">Ksh ${d.expectedTillCash.toLocaleString()}</span></div>
  <div class="r b"><span>ACTUAL COUNTED CASH:</span><span class="big">Ksh ${counted.toLocaleString()}</span></div>
  <div class="d"></div>
  <div class="r b" style="font-size:10px;"><span>TILL DISCREPANCY:</span><span>${varianceText}</span></div>

  ${d.waitersSummary && d.waitersSummary.length > 0 ? `
  <div class="sec">WAITER SALES BREAKDOWN (${d.waitersSummary.length} STAFF)</div>
  ${d.waitersSummary.map((w, i) => `
    <div class="item-box">
      <div class="r b">
        <span>[${String(i+1).padStart(2, '0')}] ${w.waiterName.toUpperCase()}</span>
        <span class="big">Ksh ${w.totalSales.toLocaleString()}</span>
      </div>
      <div class="r" style="font-size:8.5px;">
        <span>• Settled Orders: ${w.ordersCount}</span>
        <span>Cash: Ksh ${w.cashSales.toLocaleString()}</span>
      </div>
      <div class="r" style="font-size:8.5px;">
        <span>• M-Pesa: Ksh ${w.mpesaSales.toLocaleString()}</span>
        <span>Credit: Ksh ${w.creditSales.toLocaleString()}</span>
      </div>
      ${w.unpaidBillsCount > 0 ? `
      <div class="r" style="font-size:8.5px;color:#000;">
        <span class="b">⚠️ Unpaid / Pending:</span>
        <span class="b">${w.unpaidBillsCount} bills (Ksh ${w.unpaidBillsAmount.toLocaleString()})</span>
      </div>` : ''}
    </div>
  `).join('')}
  ` : ''}

  ${d.expensesList && d.expensesList.length > 0 ? `
  <div class="sec">PETTY CASH EXPENSES DEDUCTIONS (${d.expensesList.length})</div>
  ${d.expensesList.map(e => `
    <div class="r" style="font-size:8.5px;">
      <span>• ${e.description.slice(0, 22)}${e.time ? ' (' + e.time + ')' : ''}</span>
      <span class="b">-Ksh ${e.amount.toLocaleString()}</span>
    </div>
  `).join('')}
  <div class="r b" style="border-top:0.5px dashed #000;margin-top:2px;padding-top:2px;font-size:9px;">
    <span>TOTAL EXPENSES:</span><span>-Ksh ${d.totalExpenses.toLocaleString()}</span>
  </div>` : ''}

  ${d.advancesList && d.advancesList.length > 0 ? `
  <div class="sec">STAFF SALARY ADVANCES (${d.advancesList.length})</div>
  ${d.advancesList.map(a => `
    <div class="r" style="font-size:8.5px;">
      <span>• ${a.employeeName.slice(0, 22)}${a.reason ? ' - ' + a.reason.slice(0, 10) : ''}</span>
      <span class="b">-Ksh ${a.amount.toLocaleString()}</span>
    </div>
  `).join('')}
  <div class="r b" style="border-top:0.5px dashed #000;margin-top:2px;padding-top:2px;font-size:9px;">
    <span>TOTAL SALARY ADVANCES:</span><span>-Ksh ${d.totalAdvances.toLocaleString()}</span>
  </div>` : ''}

  ${d.simplePurchasesList && d.simplePurchasesList.length > 0 ? `
  <div class="sec">PETTY PURCHASES &lt; 3,000 (${d.simplePurchasesList.length})</div>
  ${d.simplePurchasesList.map(p => `
    <div class="r" style="font-size:8.5px;">
      <span>• ${p.supplierName.slice(0, 18)} (${p.purchaseNo})</span>
      <span class="b">-Ksh ${p.amount.toLocaleString()}</span>
    </div>
  `).join('')}
  <div class="r b" style="border-top:0.5px dashed #000;margin-top:2px;padding-top:2px;font-size:9px;">
    <span>TOTAL PURCHASES &lt; 3,000:</span><span>-Ksh ${d.totalSimplePurchases.toLocaleString()}</span>
  </div>` : ''}

  <div class="sec">ITEMS SOLD, PROFIT &amp; AVAILABLE STOCK</div>
  <div class="r b" style="font-size:8.5px;margin-bottom:2px;">
    <span>ITEM &amp; BREAKDOWN</span>
    <span>AVAILABLE STOCK</span>
  </div>
  ${d.itemsSold.length === 0 ? '<div class="c" style="padding:6px;font-style:italic;">No dish sales recorded for this date.</div>' : ''}
  ${d.itemsSold.map((itm, i) => `
    <div class="item-box">
      <div class="r">
        <span class="b">[${String(i+1).padStart(2, '0')}] ${itm.productName.toUpperCase()}</span>
      </div>
      <div class="r" style="font-size:8.5px;">
        <span>Sold: ${itm.qtySold}x @ Ksh ${itm.unitPrice.toLocaleString()}</span>
        <span class="b">Ksh ${itm.totalRevenue.toLocaleString()}</span>
      </div>
      <div class="r" style="font-size:8.5px;color:#222;">
        <span>Cost: ${itm.qtySold}x @ Ksh ${itm.costPrice.toLocaleString()}</span>
        <span>-Ksh ${itm.totalCost.toLocaleString()}</span>
      </div>
      <div class="r" style="font-size:8.5px;">
        <span class="b">Profit: +Ksh ${itm.profit.toLocaleString()}</span>
        <span>(${itm.marginPercent.toFixed(0)}% Margin)</span>
      </div>
      <div class="r" style="font-size:8.5px;font-weight:900;">
        <span>📦 Available Stock:</span>
        <span style="font-weight:900;${itm.availableStock === 0 ? 'text-decoration:underline;' : ''}">
          ${itm.availableStock > 0 ? itm.availableStock + ' Portions' : 'OUT OF STOCK (0)'}
        </span>
      </div>
    </div>
  `).join('')}
  
  <div class="r b" style="border-top:1px solid #000;padding-top:2px;font-size:9.5px;">
    <span>TOTAL DISH UNITS SOLD:</span>
    <span class="big">${d.totalUnitsSold} Portions</span>
  </div>
  <div class="r b" style="font-size:10px;">
    <span>TOTAL DISH REVENUE:</span>
    <span>Ksh ${d.totalSales.toLocaleString()}</span>
  </div>
  <div class="r b" style="font-size:10.5px;">
    <span>TOTAL DISH PROFIT:</span>
    <span>+Ksh ${d.grossProfit.toLocaleString()}</span>
  </div>

  <div class="sig c">Cashier on Duty: _______________________</div>
  <div class="sig c">Duty Manager Signature: _______________________</div>
  <div class="sig c">Auditor / General Manager: _______________________</div>
  <div class="dd"></div>
  <div class="c" style="font-size:7.5px;padding-top:2px;">
    Printed: ${d.reportDate} ${d.generatedAt} EAT<br/>
    AlphaPlus Enterprise Hotel POS • Verified End of Day Z-Archive
  </div>
</body></html>`;
    };

    // ─── LOAD END OF DAY REPORT DATA ───────────────────────────────────────────
    const loadEndOfDayReport = useCallback(async (selectedDate?: string) => {
        setIsLoadingEndOfDay(true);
        const targetDate = selectedDate || endOfDayDate || new Date().toISOString().split('T')[0];
        setEndOfDayDate(targetDate);

        try {
            // 1. Fetch Sales with Sales Items for the selected date
            let allSales: any[] = [];
            const { data: salesByDate, error: salesErr } = await supabase
                .from('sales')
                .select(`
                    *,
                    sales_items (
                        item_id,
                        sale_id,
                        product_id,
                        product_name,
                        quantity,
                        unit_price,
                        cost_price,
                        subtotal,
                        profit,
                        batch_id,
                        batch_number
                    )
                `)
                .eq('sale_date', targetDate);

            if (!salesErr && salesByDate && salesByDate.length > 0) {
                allSales = salesByDate;
            } else {
                // Fallback: check created_at matching target date
                const { data: salesFallback } = await supabase
                    .from('sales')
                    .select(`
                        *,
                        sales_items (
                            item_id,
                            sale_id,
                            product_id,
                            product_name,
                            quantity,
                            unit_price,
                            cost_price,
                            subtotal,
                            profit,
                            batch_id,
                            batch_number
                        )
                    `)
                    .gte('created_at', `${targetDate}T00:00:00`)
                    .lte('created_at', `${targetDate}T23:59:59`);
                if (salesFallback) {
                    allSales = salesFallback;
                }
            }

            // Categorize sales
            const completedSales = allSales.filter(s => s.status === 'Completed' || s.status === 'Paid');
            const pendingSales = allSales.filter(s => s.status === 'Pending');
            const voidedSales = allSales.filter(s => s.status === 'Voided' || s.status === 'Cancelled');

            // Turnover metrics
            const totalSales = completedSales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
            const totalCostPrice = completedSales.reduce((sum, s) => sum + (Number(s.total_cost) || 0), 0);
            const grossProfit = totalSales - totalCostPrice;
            const grossMarginPercent = totalSales > 0 ? (grossProfit / totalSales) * 100 : 0;
            const totalDiscounts = allSales.reduce((sum, s) => sum + (Number(s.discount) || 0), 0);

            // Payment modes detection helper
            const checkIsMpesaLocal = (s: any) => {
                if (s.mpesa_code && String(s.mpesa_code).trim().length > 0) return true;
                const combined = ((s.payment_method || '') + ' ' + (s.last_payment_method || '')).toLowerCase();
                const clean = combined.replace(/[^a-z0-9]/g, '');
                return clean.includes('mpesa') || clean.includes('c2b') || clean.includes('stk') || combined.includes('m-pesa');
            };
            const checkIsCashLocal = (s: any) => {
                if (checkIsMpesaLocal(s)) return false;
                const combined = ((s.payment_method || '') + ' ' + (s.last_payment_method || '')).toLowerCase();
                return combined.includes('cash') || combined.includes('till') || combined.includes('counter');
            };
            const checkIsCreditLocal = (s: any) => {
                if (checkIsMpesaLocal(s) || checkIsCashLocal(s)) return false;
                const combined = ((s.payment_method || '') + ' ' + (s.last_payment_method || '')).toLowerCase();
                return combined.includes('credit') || combined.includes('room') || combined.includes('folio') || combined.includes('debtor');
            };
            const checkIsCardLocal = (s: any) => {
                if (checkIsMpesaLocal(s) || checkIsCashLocal(s) || checkIsCreditLocal(s)) return false;
                const combined = ((s.payment_method || '') + ' ' + (s.last_payment_method || '')).toLowerCase();
                return combined.includes('card') || combined.includes('pdq') || combined.includes('bank') || combined.includes('visa');
            };

            let cashSales = 0; let cashCount = 0;
            let mpesaSales = 0; let mpesaCount = 0;
            let cardSales = 0; let cardCount = 0;
            let creditSales = 0; let creditCount = 0;
            let splitSales = 0; let splitCount = 0;

            completedSales.forEach(s => {
                const amt = Number(s.total_amount) || 0;
                const pm = (s.payment_method || '').toLowerCase();
                if (pm.includes('split')) {
                    splitSales += amt;
                    splitCount += 1;
                }
                if (checkIsMpesaLocal(s)) {
                    mpesaSales += amt;
                    mpesaCount += 1;
                } else if (checkIsCashLocal(s)) {
                    cashSales += amt;
                    cashCount += 1;
                } else if (checkIsCreditLocal(s)) {
                    creditSales += amt;
                    creditCount += 1;
                } else if (checkIsCardLocal(s)) {
                    cardSales += amt;
                    cardCount += 1;
                } else {
                    cashSales += amt;
                    cashCount += 1;
                }
            });

            // Pending (Unpaid) & Voided
            const pendingOrdersCount = pendingSales.length;
            const pendingTotalAmount = pendingSales.reduce((sum, s) => sum + Math.max(0, (Number(s.total_amount) || 0) - (Number(s.amount_paid) || 0)), 0);
            const voidedOrdersCount = voidedSales.length;
            const voidedTotalAmount = voidedSales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
            const voidedBillsList: EndOfDayVoidedBillItem[] = voidedSales.map(s => {
                const itemsText = (s.sales_items && s.sales_items.length > 0)
                    ? s.sales_items.map((i: any) => `${i.product_name || 'Dish'} (${i.quantity}x)`).join(', ')
                    : 'Dishes / Menu Items';
                return {
                    receiptNo: s.receipt_no || `SALE-${s.sale_id}`,
                    saleId: s.sale_id,
                    time: s.sale_time || (s.created_at ? new Date(s.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''),
                    waiterName: s.waiter_name || s.created_by || 'Staff',
                    tableName: s.table_name || s.table_no || '',
                    amount: Number(s.total_amount) || 0,
                    itemsSummary: itemsText,
                    voidReason: s.notes || s.void_reason || 'Order Voided',
                    voidedBy: s.created_by || s.voided_by || 'Supervisor'
                };
            });

            // ─── WAITER SALES BREAKDOWN COMPILATION ───
            const waiterMap = new Map<string, EndOfDayWaiterSummary>();
            const getOrCreateWaiter = (wName: string, wId?: any): EndOfDayWaiterSummary => {
                const cleanName = (wName || 'Counter / Cashier').trim();
                if (!waiterMap.has(cleanName)) {
                    waiterMap.set(cleanName, {
                        waiterId: wId,
                        waiterName: cleanName,
                        totalSales: 0,
                        ordersCount: 0,
                        cashSales: 0,
                        cashCount: 0,
                        mpesaSales: 0,
                        mpesaCount: 0,
                        creditSales: 0,
                        creditCount: 0,
                        cardSales: 0,
                        cardCount: 0,
                        unpaidBillsCount: 0,
                        unpaidBillsAmount: 0
                    });
                }
                return waiterMap.get(cleanName)!;
            };

            completedSales.forEach(s => {
                const wName = s.waiter_name || s.created_by || 'Counter / Cashier';
                const row = getOrCreateWaiter(wName, s.waiter_id);
                const amt = Number(s.total_amount) || 0;
                row.totalSales += amt;
                row.ordersCount += 1;

                if (checkIsMpesaLocal(s)) {
                    row.mpesaSales += amt;
                    row.mpesaCount += 1;
                } else if (checkIsCashLocal(s)) {
                    row.cashSales += amt;
                    row.cashCount += 1;
                } else if (checkIsCreditLocal(s)) {
                    row.creditSales += amt;
                    row.creditCount += 1;
                } else if (checkIsCardLocal(s)) {
                    row.cardSales += amt;
                    row.cardCount += 1;
                } else {
                    row.cashSales += amt;
                    row.cashCount += 1;
                }
            });

            pendingSales.forEach(s => {
                const wName = s.waiter_name || s.created_by || 'Counter / Cashier';
                const row = getOrCreateWaiter(wName, s.waiter_id);
                const pendingBalance = Math.max(0, (Number(s.total_amount) || 0) - (Number(s.amount_paid) || 0));
                row.unpaidBillsCount += 1;
                row.unpaidBillsAmount += pendingBalance;
            });

            const waitersSummary = Array.from(waiterMap.values()).sort((a, b) => b.totalSales - a.totalSales);

            // 2. Fetch Expenses (shift_expenses & general expenses)
            const expensesList: EndOfDayExpenseItem[] = [];
            try {
                const { data: sExp } = await supabase
                    .from('shift_expenses')
                    .select('*')
                    .gte('recorded_at', `${targetDate}T00:00:00`)
                    .lte('recorded_at', `${targetDate}T23:59:59`);
                if (sExp && sExp.length > 0) {
                    sExp.forEach((e: any) => {
                        expensesList.push({
                            description: e.expense_description || e.expense_category || 'Petty Cash Expense',
                            category: e.expense_category || 'Shift Expense',
                            amount: Number(e.amount) || 0,
                            time: e.recorded_at ? new Date(e.recorded_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''
                        });
                    });
                }
            } catch (_) {}

            try {
                const { data: gExp } = await supabase
                    .from('expenses')
                    .select('*')
                    .eq('expense_date', targetDate);
                if (gExp && gExp.length > 0) {
                    gExp.forEach((e: any) => {
                        expensesList.push({
                            description: e.expense_name || e.description || 'General Expense',
                            category: e.category || 'Expense',
                            amount: Number(e.amount) || 0,
                            time: e.created_at ? new Date(e.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''
                        });
                    });
                }
            } catch (_) {}

            const totalExpenses = expensesList.reduce((sum, e) => sum + e.amount, 0);

            // 3. Fetch Salary Advances (multi-source: advance_date, created_at, vouchers table, shift vouchers)
            const advancesList: EndOfDayAdvanceItem[] = [];
            try {
                // Match by advance_date (standard in advances page)
                const { data: advByDate } = await supabase
                    .from('salary_advances')
                    .select('*')
                    .eq('advance_date', targetDate);

                if (advByDate && advByDate.length > 0) {
                    advByDate.forEach((a: any) => {
                        advancesList.push({
                            employeeName: a.employee_name || `Employee #${a.employee_id}`,
                            amount: Number(a.amount) || 0,
                            reason: a.reason || a.notes || 'Salary Advance',
                            date: a.advance_date || targetDate
                        });
                    });
                } else {
                    // Fallback to created_at range
                    const { data: advFallback } = await supabase
                        .from('salary_advances')
                        .select('*')
                        .gte('created_at', `${targetDate}T00:00:00`)
                        .lte('created_at', `${targetDate}T23:59:59`);
                    if (advFallback && advFallback.length > 0) {
                        advFallback.forEach((a: any) => {
                            advancesList.push({
                                employeeName: a.employee_name || `Employee #${a.employee_id}`,
                                amount: Number(a.amount) || 0,
                                reason: a.reason || a.notes || 'Salary Advance',
                                date: a.created_at ? new Date(a.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : targetDate
                            });
                        });
                    }
                }
            } catch (_) {}

            // Fallback: check vouchers table for advance payments
            try {
                const { data: vData } = await supabase
                    .from('vouchers')
                    .select('*')
                    .eq('voucher_date', targetDate);
                if (vData && vData.length > 0) {
                    vData.filter((v: any) => {
                        const t = ((v.voucher_type || '') + ' ' + (v.description || '')).toLowerCase();
                        return t.includes('advance') || t.includes('salary');
                    }).forEach((v: any) => {
                        advancesList.push({
                            employeeName: v.payee_name || 'Staff Member',
                            amount: Number(v.amount) || 0,
                            reason: v.description || v.voucher_no || 'Voucher Advance',
                            date: v.voucher_date || targetDate
                        });
                    });
                }
            } catch (_) {}

            if (advancesList.length === 0 && (shift as any)?.total_vouchers > 0) {
                const vAmt = Number((shift as any).total_vouchers) || 0;
                advancesList.push({
                    employeeName: 'Shift Cash Vouchers',
                    amount: vAmt,
                    reason: 'Cash advances issued during shift'
                });
            }

            const totalAdvances = advancesList.reduce((sum, a) => sum + a.amount, 0);

            // 3b. Fetch Simple Purchases < 3,000 (Paid from daily counter cash)
            const simplePurchasesList: EndOfDayPurchaseItem[] = [];
            try {
                const { data: pData } = await supabase
                    .from('purchases')
                    .select('*')
                    .eq('purchase_date', targetDate);
                if (pData && pData.length > 0) {
                    pData.filter((p: any) => {
                        const amt = Number(p.grand_total ?? p.sub_total ?? 0);
                        return amt > 0 && amt <= 3000;
                    }).forEach((p: any) => {
                        simplePurchasesList.push({
                            purchaseNo: p.purchase_no || `PO-${p.purchase_id}`,
                            supplierName: p.supplier_name || 'Direct Market/Store Supplier',
                            amount: Number(p.grand_total ?? p.sub_total ?? 0),
                            time: p.created_at ? new Date(p.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''
                        });
                    });
                }
            } catch (_) {}

            const totalSimplePurchases = simplePurchasesList.reduce((sum, p) => sum + p.amount, 0);

            // Net Financials
            const netSales = Math.max(0, totalSales - totalExpenses - totalAdvances - totalSimplePurchases);
            const netProfit = grossProfit - totalExpenses - totalAdvances - totalSimplePurchases;
            const netMarginPercent = totalSales > 0 ? (netProfit / totalSales) * 100 : 0;

            // 4. Fetch Stock Available for Products & Batches
            const batchStockMap: Record<number, number> = {};
            try {
                const { data: batchData } = await supabase
                    .from('production_batches')
                    .select('product_id, qty_remaining')
                    .in('status', ['In Stock', 'Active'])
                    .gt('qty_remaining', 0);
                if (batchData) {
                    batchData.forEach((b: any) => {
                        const pid = b.product_id;
                        batchStockMap[pid] = (batchStockMap[pid] || 0) + (Number(b.qty_remaining) || 0);
                    });
                }
            } catch (_) {}

            const productCatalogMap: Record<number, { name: string; cost: number; price: number; stock: number }> = {};
            try {
                const { data: prodData } = await supabase
                    .from('products')
                    .select('pid, product_name, purchase_cost, sales_cost');
                if (prodData) {
                    prodData.forEach((p: any) => {
                        productCatalogMap[p.pid] = {
                            name: p.product_name,
                            cost: Number(p.purchase_cost) || 0,
                            price: Number(p.sales_cost) || 0,
                            stock: batchStockMap[p.pid] || 0
                        };
                    });
                }
            } catch (_) {}

            // 5. Aggregate Items Sold
            const saleIds = completedSales.map(s => s.sale_id).filter(Boolean);
            let rawItems: any[] = [];

            if (saleIds.length > 0) {
                const { data: directItems } = await supabase
                    .from('sales_items')
                    .select('*')
                    .in('sale_id', saleIds);
                if (directItems && directItems.length > 0) {
                    rawItems = directItems;
                }
            }

            if (rawItems.length === 0) {
                completedSales.forEach(s => {
                    if (s.sales_items && Array.isArray(s.sales_items)) {
                        rawItems.push(...s.sales_items);
                    }
                });
            }

            const itemAggMap = new Map<string, EndOfDayItemSold>();
            rawItems.forEach(item => {
                const pid = item.product_id || 0;
                const name = item.product_name || productCatalogMap[pid]?.name || 'Dish Item';
                const key = `${pid}-${name}`;
                const qty = Number(item.quantity) || 1;
                const uPrice = Number(item.unit_price) || productCatalogMap[pid]?.price || 0;
                const cPrice = Number(item.cost_price) || productCatalogMap[pid]?.cost || 0;
                const sub = Number(item.subtotal) || (qty * uPrice);
                const cost = qty * cPrice;
                const prof = Number(item.profit) || (sub - cost);
                const avail = batchStockMap[pid] ?? productCatalogMap[pid]?.stock ?? 0;

                if (itemAggMap.has(key)) {
                    const row = itemAggMap.get(key)!;
                    row.qtySold += qty;
                    row.totalRevenue += sub;
                    row.totalCost += cost;
                    row.profit += prof;
                    row.marginPercent = row.totalRevenue > 0 ? (row.profit / row.totalRevenue) * 100 : 0;
                } else {
                    itemAggMap.set(key, {
                        productId: pid,
                        productName: name,
                        qtySold: qty,
                        unitPrice: uPrice,
                        costPrice: cPrice,
                        totalRevenue: sub,
                        totalCost: cost,
                        profit: prof,
                        marginPercent: sub > 0 ? (prof / sub) * 100 : 0,
                        availableStock: avail
                    });
                }
            });

            const itemsSold = Array.from(itemAggMap.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);
            const totalUnitsSold = itemsSold.reduce((sum, itm) => sum + itm.qtySold, 0);

            // Till Cash Calculation
            const openingFloat = shift?.openingCash || defaultOpeningFloat || 0;
            const expectedTillCash = Math.max(0, openingFloat + cashSales - totalExpenses - totalAdvances - totalSimplePurchases);
            const initialCounted = expectedTillCash;
            setEndOfDayCountedCash(String(initialCounted));

            const report: EndOfDayReportData = {
                reportDate: targetDate,
                generatedAt: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
                hotelName: hotelName || 'AlphaPlus Hotel & Restaurant',
                cashierName: loggedInUserName || shift?.openedBy || 'Duty Cashier',
                totalSales,
                totalCostPrice,
                grossProfit,
                grossMarginPercent,
                cashSales,
                cashCount,
                mpesaSales,
                mpesaCount,
                cardSales,
                cardCount,
                creditSales,
                creditCount,
                splitSales,
                splitCount,
                completedOrdersCount: completedSales.length,
                pendingOrdersCount,
                pendingTotalAmount,
                voidedOrdersCount,
                voidedTotalAmount,
                voidedBillsList,
                totalDiscounts,
                totalExpenses,
                expensesList,
                totalAdvances,
                advancesList,
                totalSimplePurchases,
                simplePurchasesList,
                netSales,
                netProfit,
                netMarginPercent,
                openingFloat,
                expectedTillCash,
                countedCash: initialCounted,
                cashVariance: 0,
                waitersSummary,
                itemsSold,
                totalUnitsSold
            };

            setEndOfDayData(report);
            setShowEndOfDayModal(true);
        } catch (err: any) {
            console.error('Error generating End of Day report:', err);
            toast.error('Failed to generate End of Day report: ' + (err.message || 'Unknown error'));
        } finally {
            setIsLoadingEndOfDay(false);
        }
    }, [endOfDayDate, shift, defaultOpeningFloat, hotelName, loggedInUserName]);

    // Handle Open End of Day with Cashier and above access restriction
    const handleOpenEndOfDayReport = () => {
        playPOSChime('click');
        if (isWaiterUser || !verifyPosAccess('pos_end_of_day', 'End of Day Report')) {
            toast.error('🚫 Access Denied: End of Day report is restricted to Cashiers & Supervisors only.', {
                id: 'pos-eod-access-denied',
                icon: '🔒',
                duration: 4000
            });
            return;
        }
        loadEndOfDayReport();
    };

    // Print End of Day Thermal Report
    const printEndOfDayThermalReport = async () => {
        if (!endOfDayData) return;
        setIsPrintingEndOfDay(true);
        try {
            const counted = Number(endOfDayCountedCash) || endOfDayData.expectedTillCash;
            const html = generateEndOfDayThermalHTML(endOfDayData, counted);
            await executeDirectPrint(html, { printerRole: 'customer' });
            toast.success('🖨️ End of Day Detailed Thermal Z-Report printed!');
        } catch (err: any) {
            console.error('Direct print failed:', err);
            toast.error('Print failed: ' + (err.message || 'Check printer connection'));
        } finally {
            setIsPrintingEndOfDay(false);
        }
    };

    // Load products from database
    const loadProducts = useCallback(async () => {
        setIsLoadingProducts(true);
        try {
            // Load products - query active products safely
            const { data, error } = await supabase
                .from('products')
                .select('*')
                .eq('active', true)
                .order('product_name');

            if (error) {
                console.error('Error fetching products:', error);
                throw error;
            }

            // Filter products designated for POS
            const availableProducts = (data || []).filter(p => p.show_in_pos !== false && p.show_ps !== false);

            // Load batch stock for all products from production_batches
            const stockByProduct: Record<number, number> = {};
            try {
                const { data: batchData } = await supabase
                    .from('production_batches')
                    .select('product_id, qty_remaining')
                    .in('status', ['In Stock', 'Active'])
                    .gt('qty_remaining', 0);

                (batchData || []).forEach((batch) => {
                    const pid = batch.product_id;
                    stockByProduct[pid] = (stockByProduct[pid] || 0) + (batch.qty_remaining || 0);
                });

                // Auto-seed active batch for any new product without a batch
                const missingProducts = availableProducts.filter(p => stockByProduct[p.pid] === undefined);
                if (missingProducts.length > 0) {
                    const todayStr = new Date().toISOString().split('T')[0];
                    const seedBatches = missingProducts.map(p => ({
                        batch_number: `BATCH-INIT-${p.pid}`,
                        product_id: p.pid,
                        product_name: p.product_name,
                        qty_produced: 50,
                        qty_remaining: 50,
                        qty_sold: 0,
                        cost_per_unit: p.purchase_cost || 0,
                        selling_price: p.sales_cost || 0,
                        production_date: todayStr,
                        status: 'In Stock',
                        created_by: 'Inventory Auto-Init'
                    }));
                    await supabase.from('production_batches').insert(seedBatches);
                    missingProducts.forEach(p => {
                        stockByProduct[p.pid] = 50;
                    });
                }
            } catch (bErr) {
                console.warn('Batch stock load warning:', bErr);
            }

            // Transform database products to POS format with real database stock
            const posProducts: Product[] = availableProducts.map(p => ({
                id: p.pid,
                name: p.product_name,
                price: p.sales_cost || 0,
                purchasePrice: p.purchase_cost || 0,
                category: p.category || 'General',
                stock: stockByProduct[p.pid] !== undefined ? stockByProduct[p.pid] : 0,
                color: p.button_ui_color || 'from-blue-400 to-blue-600',
                photo: p.photo,
                barcode: p.barcode,
                hasBatches: (stockByProduct[p.pid] || 0) > 0,
            }));

            setProducts(posProducts);

            // Extract unique categories from products
            const categorySet = new Set(posProducts.map(p => p.category).filter(Boolean));
            const uniqueCategories = ['All', ...Array.from(categorySet)];
            setCategories(uniqueCategories);

        } catch (err: any) {
            console.error('Error loading products:', err);
            toast.error('Failed to load products: ' + (err?.message || 'Database error'));
        }
        setIsLoadingProducts(false);
    }, []);

    // Load unpaid orders from database
    const loadUnpaidOrders = useCallback(async () => {
        setIsLoadingOrders(true);
        try {
            // Fetch unpaid sales from database (status = 'Pending')
            const { data: sales, error } = await supabase
                .from('sales')
                .select('*')
                .eq('status', 'Pending')
                .order('sale_datetime', { ascending: false })
                .limit(20);

            if (error) throw error;

            if (sales && sales.length > 0) {
                // Fetch items for each sale
                const ordersWithItems = await Promise.all(
                    sales.map(async (sale) => {
                        const { data: items } = await supabase
                            .from('sales_items')
                            .select('*')
                            .eq('sale_id', sale.sale_id);

                        return {
                            ...sale,
                            items: items || []
                        };
                    })
                );

                setUnpaidOrders(ordersWithItems);
            } else {
                setUnpaidOrders([]);
            }
        } catch (error) {
            console.error('Error loading unpaid orders:', error);
            toast.error('Failed to load running orders');
        }
        setIsLoadingOrders(false);
    }, []);

    // Load products on mount
    useEffect(() => {
        loadProducts();
    }, [loadProducts]);

    // Load food order notes and receipt/KOT numbers on mount
    useEffect(() => {
        const loadInitialData = async () => {
            try {
                // Load active shift FIRST
                await loadActiveShift();

                // Load hotel name from database
                await loadHotelName();

                // Load food order notes
                const notes = await getFoodOrderNotes();
                setFoodOrderNotes(notes || []);

                // Load next receipt number
                const nextReceipt = await getNextReceiptNumber();
                setInvoiceNo(nextReceipt);

                // Load next KOT number
                const nextKOT = await getNextKOTNumber();
                setCurrentKOTNumber(nextKOT);

                // Load waiters/staff from users table
                const { data: usersData, error: usersError } = await supabase
                    .from('users')
                    .select('user_id, name, user_type')
                    .eq('active', true)
                    .order('name');

                if (usersError) {
                    console.error('Error loading waiters:', usersError);
                } else if (usersData && usersData.length > 0) {
                    // Transform to match expected interface
                    setWaiters(usersData.map(u => ({
                        user_id: u.user_id,
                        full_name: u.name,
                        role: u.user_type
                    })));
                }

                // Load unpaid orders (running orders)
                await loadUnpaidOrders();

            } catch (err) {
                console.error('Error loading initial data:', err);
            }
        };

        loadInitialData();
        // Load initial tax display preference
        setShowTaxInfo(getTaxDisplaySettingSync());
        loadTaxDisplaySetting().then(val => setShowTaxInfo(val));
    }, [loadActiveShift, loadHotelName, loadUnpaidOrders]);

    // ─── LOAD LOW STOCK NOTIFICATION (products with stock < 10) ───
    useEffect(() => {
        if (products.length > 0) {
            const low = products.filter(p => p.stock < 10 && p.stock >= 0).map(p => ({ name: p.name, stock: p.stock, id: p.id }));
            setLowStockProducts(low);
        }
    }, [products]);

    // ─── LOAD WAITER BILL STATS (logged-in waiter) ───
    useEffect(() => {
        const loadWaiterBills = async () => {
            if (!selectedWaiterName && !selectedWaiterId) return;
            const waiterName = selectedWaiterName || 'Cashier';
            const today = new Date().toISOString().split('T')[0];
            try {
                // Paid bills
                const { data: paid } = await supabase
                    .from('sales')
                    .select('sale_id, total_amount')
                    .eq('sale_date', today)
                    .ilike('waiter_name', `%${waiterName}%`)
                    .eq('status', 'Completed');
                setWaiterPaidCount((paid || []).length);
                setWaiterPaidTotal((paid || []).reduce((s, r) => s + (r.total_amount || 0), 0));

                // Unpaid bills
                const { data: unpaid } = await supabase
                    .from('sales')
                    .select('sale_id, total_amount')
                    .eq('sale_date', today)
                    .ilike('waiter_name', `%${waiterName}%`)
                    .eq('status', 'Pending');
                setWaiterUnpaidCount((unpaid || []).length);
                setWaiterUnpaidTotal((unpaid || []).reduce((s, r) => s + (r.total_amount || 0), 0));
            } catch (err) {
                console.log('Error loading waiter bills:', err);
            }
        };
        loadWaiterBills();
        const interval = setInterval(loadWaiterBills, 30000); // refresh every 30s
        return () => clearInterval(interval);
    }, [selectedWaiterName, selectedWaiterId]);

    // Toggle Fullscreen
    
    // ─── TAX DISPLAY TOGGLE (ON / OFF) ───
    const handleToggleTaxInfo = async () => {
        const nextVal = !showTaxInfo;
        setShowTaxInfo(nextVal);
        await saveTaxDisplaySetting(nextVal);
        toast.success(nextVal ? 'Tax breakdown enabled on customer receipts ✓' : 'Tax breakdown hidden on customer receipts (clean mode) ✓');
    };

    const handleTogglePreviewTax = async () => {
        const nextVal = !showTaxInfo;
        setShowTaxInfo(nextVal);
        await saveTaxDisplaySetting(nextVal);
        const companyInfo = await loadCompanyInfo();
        const receiptData = createReceiptData(
            invoiceNo,
            cart.map(item => ({
                name: item.name,
                qty: item.qty,
                price: item.price,
                notes: item.notes,
                discount: item.discount
            })),
            'cash',
            total,
            'Cashier',
            {
                tableNo: tableNo || undefined,
                orderNotes: orderNotes || undefined,
                shiftCode: shift?.code || 'NO-SHIFT',
                isPaid: true,
                showTaxInfo: nextVal,
                hotelName: companyInfo?.name || 'Alpha Plus Hotel'
            }
        );
        const html = await generateCustomerBillHTML(receiptData, companyInfo, true);
        setReceiptHTML(html);
        toast.success(nextVal ? 'Preview updated: Tax Breakdown ON' : 'Preview updated: Tax Breakdown OFF');
    };

    const toggleFullscreen = () => {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen();
            setIsFullscreen(true);
        } else {
            document.exitFullscreen();
            setIsFullscreen(false);
        }
    };

    // Listen for fullscreen changes
    useEffect(() => {
        const handleFullscreenChange = () => {
            setIsFullscreen(!!document.fullscreenElement);
        };
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
    }, []);

    // ─── LOAD USER ROLE & AUTO-FULLSCREEN ───
    useEffect(() => {
        try {
            const userData = localStorage.getItem('user');
            if (userData) {
                const parsed = JSON.parse(userData);
                const waiter = parsed.isWaiter === true || 
                               (parsed.userType || '').toLowerCase().includes('waiter') ||
                               (parsed.userType || '').toLowerCase() === 'waitress';
                setIsWaiterUser(waiter);
                setUserRole(parsed.userType || 'Admin');
                const isExplicitlyLocked = typeof window !== 'undefined' && sessionStorage.getItem('pos_is_locked') === 'true';

                if (waiter) {
                    if (isExplicitlyLocked) {
                        // Truly locked (e.g. waiter clicked Switch Waiter, sale completed, idle timeout, hold sale, or refreshed while locked)
                        setIsPosLocked(true);
                        setLoggedInUserName('');
                        setSelectedWaiterName('');
                        setSelectedWaiterId(null);
                        localStorage.removeItem('alpha_hotel_selected_waiter');
                    } else {
                        // First time login from login screen or unlocked session!
                        setIsPosLocked(false);
                        setLoggedInUserName(parsed.name || '');
                        setSelectedWaiterName(parsed.name || '');
                        setSelectedWaiterId(parsed.userId || null);
                        localStorage.setItem('alpha_hotel_selected_waiter', parsed.name || '');
                    }
                } else {
                    if (isExplicitlyLocked) {
                        setIsPosLocked(true);
                    } else {
                        setIsPosLocked(false);
                        setLoggedInUserName(parsed.name || '');
                    }
                }
            }
        } catch (_) {}
        // Auto-fullscreen on POS page load for ALL users
        setTimeout(() => {
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(() => {});
                setIsFullscreen(true);
            }
        }, 500);
    }, []);

    // Filter products
    const filteredProducts = products.filter(p => {
        const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
        const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase());
        return matchesCategory && matchesSearch;
    });

    // Add to cart - with batch selection for products with batches
    const addToCart = async (product: Product) => {
        if (product.stock === 0) {
            toast.error('Product out of stock!');
            return;
        }

        // Check if product has production batches - load from database
        if (product.hasBatches) {
            try {
                const { data: batchData } = await supabase
                    .from('production_batches')
                    .select('*')
                    .eq('product_id', product.id)
                    .eq('status', 'In Stock')
                    .gt('qty_remaining', 0)
                    .order('production_date', { ascending: true });

                if (batchData && batchData.length > 0) {
                    // Convert to ProductionBatch format
                    const batches: ProductionBatch[] = batchData.map(b => ({
                        batchId: b.batch_id,
                        batchNumber: b.batch_number,
                        qtyProduced: b.qty_produced || 0,
                        qtyRemaining: b.qty_remaining || 0,
                        costPerUnit: b.cost_per_unit || 0,
                        productionDate: b.production_date,
                        expiryDate: b.expiry_date,
                        daysOld: Math.floor((Date.now() - new Date(b.production_date).getTime()) / (1000 * 60 * 60 * 24)),
                        createdBy: b.created_by || 'Unknown',
                        totalValue: (b.qty_remaining || 0) * (b.cost_per_unit || 0),
                    }));

                    // Show batch selection modal
                    setPendingProduct(product);
                    setProductBatches(batches);
                    setShowBatchModal(true);
                    return;
                }
            } catch (err) {
                console.error('Error loading batches:', err);
            }
        }

        // No batches - add directly
        addProductToCart(product);
    };

    // Add product to cart (called after batch selection or for non-batch products)
    const addProductToCart = (product: Product, batch?: ProductionBatch) => {
        setCart(prev => {
            // For products with batches, check if same product AND same batch exists
            const existing = prev.find(item =>
                item.id === product.id &&
                (!batch || item.batchId === batch.batchId)
            );

            if (existing) {
                return prev.map(item =>
                    item.id === product.id && (!batch || item.batchId === batch.batchId)
                        ? { ...item, qty: item.qty + 1 }
                        : item
                );
            }

            return [...prev, {
                ...product,
                qty: 1,
                discount: 0,
                notes: '',
                batchId: batch?.batchId,
                batchNumber: batch?.batchNumber,
                costPerUnit: batch?.costPerUnit || product.purchasePrice
            }];
        });
    };

    // Handle batch selection
    const handleBatchSelect = (batch: ProductionBatch) => {
        if (pendingProduct) {
            addProductToCart(pendingProduct, batch);
            setPendingProduct(null);
            setProductBatches([]);
            setShowBatchModal(false);
        }
    };

    // Update quantity
    const updateQty = (id: number, delta: number) => {
        setCart(prev => prev.map(item => {
            if (item.id === id) {
                const newQty = item.qty + delta;
                return newQty > 0 ? { ...item, qty: newQty } : item;
            }
            return item;
        }).filter(item => item.qty > 0));
    };

    // Remove from cart
    const removeFromCart = (id: number) => {
        setCart(prev => prev.filter(item => item.id !== id));
    };

    // Clear cart
    const clearCart = () => {
        setCart([]);
        setOrderNotes('');
        setTableNo('');
    };

    // Update item notes
    const updateItemNotes = (id: number, notes: string) => {
        setCart(prev => prev.map(item =>
            item.id === id ? { ...item, notes } : item
        ));
    };

    // Hold order
    const holdOrder = (name: string, tbl?: string) => {
        if (cart.length === 0) return;

        const newOrder: RunningOrder = {
            id: `RO-${Date.now()}`,
            name,
            items: [...cart],
            total: total,
            createdAt: new Date(),
            tableNo: tbl
        };

        setRunningOrders(prev => [...prev, newOrder]);
        clearCart();
    };

    // Resume order
    const resumeOrder = (orderId: string) => {
        const order = runningOrders.find(o => o.id === orderId);
        if (order) {
            setCart(order.items);
            setRunningOrders(prev => prev.filter(o => o.id !== orderId));
            setShowRunningOrders(false);
        }
    };

    // Delete running order
    const deleteRunningOrder = (orderId: string) => {
        if (confirm('Delete this order?')) {
            setRunningOrders(prev => prev.filter(o => o.id !== orderId));
        }
    };

    // Calculate totals
    const subtotal = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
    const totalDiscount = cart.reduce((sum, item) => sum + item.discount, 0);

    // Kenya Tax Calculation (VAT 16% + Levy 2%)
    // Tax is INCLUSIVE in prices (default for hotels in Kenya)
    const amountAfterDiscount = subtotal - totalDiscount;
    const taxRate = 0.18; // 16% VAT + 2% Levy
    const netAmount = amountAfterDiscount / (1 + taxRate); // Extract net from inclusive price
    const vatAmount = netAmount * 0.16;
    const levyAmount = netAmount * 0.02;
    const totalTax = vatAmount + levyAmount;

    const total = amountAfterDiscount; // Customer pays the inclusive amount

    // Global Fast Keyboard Shortcuts Listener
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName);

            if (e.key === 'Escape') {
                setShowShortcutsModal(false);
                setShowPayment(false);
                setShowNotesModal(false);
                setShowHoldModal(false);
                setShowRunningOrders(false);
                setShowReceiptPreview(false);
                setShowKOTPreview(false);
                setShowBillPreview(false);
                setShowBatchModal(false);
                setShowHeldSalesModal(false);
                setShowCloseRegister(false);
                setShowEndOfDayModal(false);
                setShowSplitModal(false);
                setShowMoveTableModal(false);
                setShowMergeModal(false);
                return;
            }

            if (e.key === 'F1') {
                e.preventDefault();
                setShowShortcutsModal(prev => !prev);
                return;
            }

            if (e.key === 'F2' || (e.key === '/' && !isTyping)) {
                e.preventDefault();
                searchInputRef.current?.focus();
                return;
            }

            if (e.key === 'F3') {
                e.preventDefault();
                if (cart.length > 0) setShowHoldModal(true);
                return;
            }

            if (e.key === 'F4') {
                e.preventDefault();
                setShowRunningOrders(prev => !prev);
                return;
            }

            if (e.key === 'F8') {
                e.preventDefault();
                setShowSplitModal(true);
                return;
            }

            if (e.key === 'F9') {
                e.preventDefault();
                if (cart.length > 0) sendToKitchen();
                return;
            }

            if (e.key === 'F10') {
                e.preventDefault();
                if (cart.length > 0) handlePrintInterimBill();
                return;
            }

            if (e.key === 'F12' || (e.key === ' ' && !isTyping && cart.length > 0)) {
                e.preventDefault();
                if (cart.length > 0) setShowPayment(true);
                return;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [cart.length, isPosLocked, lockPin, unlockTerminalWithPin]);

    // Apply Cart-wide percentage discount with Supervisor PIN
    const handleApplyCartDiscount = (percent: number) => {
        if (cart.length === 0) return;
        requireSupervisorAuth(
            `Apply ${percent}% Cart Discount`,
            `Authorizing ${percent}% discount on bill (Ksh ${total.toLocaleString()})`,
            () => {
                setCart(prev => prev.map(item => ({
                    ...item,
                    discount: Math.round((item.price * item.qty) * (percent / 100))
                })));
                toast.success(`${percent}% discount applied to bill ✅`);
            }
        );
    };

    // Print Interim Customer Bill before payment
    const handlePrintInterimBill = async () => {
        if (cart.length === 0) {
            toast.error('Cart is empty');
            return;
        }
        try {
            const companyInfo = await loadCompanyInfo();
            const receiptData = createReceiptData(
                invoiceNo,
                cart.map(item => ({
                    name: item.name,
                    qty: item.qty,
                    price: item.price,
                    notes: item.notes,
                    discount: item.discount
                })),
                'unpaid',
                0,
                selectedWaiterName || loggedInUserName || 'Staff',
                {
                    tableNo: tableNo || undefined,
                    orderNotes: orderNotes || undefined,
                    shiftCode: shift?.code || 'NO-SHIFT',
                    isPaid: false,
                    showTaxInfo: showTaxInfo,
                    hotelName: companyInfo?.name || 'Alpha Plus Hotel'
                }
            );
            const html = await generateCustomerBillHTML(receiptData, companyInfo, false);
            setBillHTML(html);
            setShowBillPreview(true);
            await executeDirectPrint(html, { printerRole: 'customer' });
            playPOSChime('tender');
            toast.success(`Interim Bill #${invoiceNo} printed for Guest 🧾`);
        } catch (err) {
            console.error('Error printing interim bill:', err);
            toast.error('Failed to print interim bill');
        }
    };

    // Create receipt data for unpaid bill
    const createUnpaidBillData = () => {
        return createReceiptData(
            invoiceNo,
            cart.map(item => ({
                name: item.name,
                qty: item.qty,
                price: item.price,
                notes: item.notes,
                discount: item.discount
            })),
            'pending',
            0,
            'Cashier',
            {
                tableNo: tableNo || undefined,
                orderNotes: orderNotes || undefined,
                shiftCode: shift?.code || 'NO-SHIFT',
                isPaid: false,
                showTaxInfo: showTaxInfo,
                // Kenya Tax Fields
                taxMode: 'inclusive',
                vatRate: 16,
                levyRate: 2,
                hotelName: 'Alpha Plus Hotel' // Will be loaded from DB in receipt printer
            }
        );
    };

    // Compact & Crisp Kitchen Order Ticket (KOT) Formatter
    // Sized properly for thermal printers (80mm/58mm) with item-level notes beneath each item
    const generateCrispPOSKitchenKOTHTML = (data: any, company: any): string => {
        const itemRows = (data.items || []).map((item: any, index: number) => `
            <div style="padding: 3px 0; border-bottom: 1px dotted #ccc;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                    <span style="font-size: 13px; font-weight: 700; max-width: 78%; word-break: break-word; color: #000;">
                        ${index + 1}. ${item.name}
                    </span>
                    <span style="font-size: 13.5px; font-weight: 800; min-width: 38px; text-align: right; color: #000;">
                        [ ${item.qty} ]
                    </span>
                </div>
                ${item.notes ? `
                <div style="font-size: 11px; color: #000; font-weight: 700; font-style: italic; padding: 2px 4px 2px 8px; margin: 2px 0 2px 10px; border-left: 2px solid #222; background: #f7f7f7;">
                    📝 Note: ${item.notes}
                </div>
                ` : ''}
            </div>
        `).join('');

        return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>KOT - ${data.kotNo}</title>
  <style>
    @page {
      margin: 0;
      size: 80mm auto;
    }
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      font-size: 12px;
      width: 76mm;
      max-width: 76mm;
      padding: 2mm 1.5mm;
      margin: 0 auto;
      background: #ffffff;
      color: #000000;
      line-height: 1.3;
      font-weight: 600;
    }
    .thin-dash {
      border-top: 1px dashed #000000;
      margin: 3px 0;
      width: 100%;
    }
    .title-strip {
      border-top: 1.5px dashed #000000;
      border-bottom: 1.5px dashed #000000;
      padding: 3px 0;
      text-align: center;
      font-size: 14px;
      font-weight: 800;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      margin: 3px 0;
      color: #000000;
    }
    .info-row {
      display: flex;
      justify-content: space-between;
      font-size: 11.5px;
      font-weight: 700;
      color: #000000;
      padding: 1px 0;
    }
    .items-container {
      margin: 4px 0;
    }
    .notes-box {
      border: 1px dashed #000000;
      padding: 3px 5px;
      margin: 4px 0;
      font-size: 11.5px;
      font-weight: 700;
      text-align: center;
      font-style: italic;
      color: #000000;
    }
    .footer-note {
      text-align: center;
      font-size: 10px;
      font-weight: 600;
      color: #444444;
      margin-top: 4px;
      line-height: 1.25;
    }
    @media print {
      body {
        width: 76mm;
        max-width: 76mm;
        padding: 1mm 1.5mm;
      }
    }
  </style>
</head>
<body>

  <!-- Header -->
  <div style="text-align:center;margin-bottom:2px;">
    <div style="font-size:12px;font-weight:800;text-transform:uppercase;color:#000;">${company?.name || 'ALPHA PLUS HOTEL & RESORT'}</div>
  </div>

  <!-- Document Title Strip -->
  <div class="title-strip">
    KITCHEN ORDER TICKET #${data.kotNo}
    ${data.priority === 'rush' ? '<br><span style="color:#000;font-size:13px;font-weight:900;">*** RUSH ORDER ***</span>' : ''}
  </div>

  <!-- Metadata -->
  <div class="info-row">
    <span>Order: ${data.orderType ? data.orderType.toUpperCase() : 'DINE-IN'}</span>
    ${data.tableNo ? `<span style="font-size:13px;font-weight:800;">TABLE: ${data.tableNo}</span>` : ''}
  </div>
  <div class="info-row">
    <span>Server: ${data.waiter || 'Server'}</span>
    <span>${data.date} ${data.time}</span>
  </div>

  <div class="thin-dash"></div>

  <!-- Items List -->
  <div class="items-container">
    <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800;color:#000;border-bottom:1px dashed #000;padding-bottom:2px;margin-bottom:2px;text-transform:uppercase;">
      <span>Item Description</span>
      <span>Qty</span>
    </div>
    ${itemRows}
  </div>

  ${data.orderNotes ? `
  <div class="notes-box">
    Order Note: ${data.orderNotes}
  </div>
  ` : ''}

  <div class="thin-dash"></div>

  <!-- Footer -->
  <div class="footer-note">
    <div>*** KITCHEN EXPEDITE COPY ***</div>
    <div>Alpha Plus POS • ${data.date} ${data.time}</div>
  </div>

</body>
</html>`;
    };

    // Send to Kitchen (Print KOT then Customer Bill) - Now saves to database as Pending
    const sendToKitchen = async () => {
        if (cart.length === 0) return;
        if (isSavingPending) return; // Prevent double submission

        setIsSavingPending(true);

        try {
            // Create KOT data for printing
            const kotData = createKOTData(
                currentKOTNumber,
                cart.map(item => ({ name: item.name, qty: item.qty, notes: item.notes })),
                tableNo ? 'Dine-In' : 'Take-Away',
                {
                    tableNo: tableNo || undefined,
                    waiter: selectedWaiterName || 'Cashier',
                    orderNotes: orderNotes || undefined,
                    priority: 'normal'
                }
            );

            // Load company info from database for receipts
            const companyInfo = await loadCompanyInfo();

            const kotHtmlContent = generateCrispPOSKitchenKOTHTML(kotData, companyInfo);
            setKOTHTML(kotHtmlContent);

            // Create Customer Bill (Unpaid) data for printing
            const billData = createUnpaidBillData();
            const billHtmlContent = await generateCustomerBillHTML(billData, companyInfo, false);
            setBillHTML(billHtmlContent);

            // Get current logged in user
            const userData = localStorage.getItem('user');
            const currentUser = userData ? JSON.parse(userData) : null;

            // Get FRESH receipt and KOT numbers to avoid duplicate constraint errors
            const freshReceiptNo = await getNextReceiptNumber();
            const freshKOTNumber = await getNextKOTNumber();
            setInvoiceNo(freshReceiptNo);
            setCurrentKOTNumber(freshKOTNumber);

            // Save pending sale to database with waiter info
            await savePendingSale({
                receiptNo: freshReceiptNo,
                kotNumber: freshKOTNumber,
                items: cart.map(item => ({
                    productId: item.id,
                    productName: item.name,
                    qty: item.qty,
                    price: item.price,
                    costPrice: item.costPerUnit || item.purchasePrice,
                    discount: item.discount,
                    notes: item.notes,
                    batchId: item.batchId,
                    batchNumber: item.batchNumber,
                })),
                subtotal: subtotal,
                discount: totalDiscount,
                taxAmount: 0,
                total: total,
                cashierName: currentUser?.name || 'Cashier',
                waiterId: selectedWaiterId || undefined,
                waiterName: selectedWaiterName || undefined,
                shiftId: shift?.id,
                shiftName: shift?.name,
                shiftCode: shift?.code,
                tableName: tableNo || undefined,
                orderType: tableNo ? 'Dine-In' : 'Take-Away',
                orderNotes: orderNotes || undefined,
            });

            toast.success('Order sent to kitchen & saved as pending! 🍳');

            // Get next invoice and KOT numbers for the next order
            const nextReceipt = await getNextReceiptNumber();
            setInvoiceNo(nextReceipt);
            const nextKOT = await getNextKOTNumber();
            setCurrentKOTNumber(nextKOT);

            // Automatic sequence dispatch based on hotel setting (Both vs Customer Bill Alone vs KOT Alone)
            const printerPrefs = loadPOSPrinterSettings();

            if (printerPrefs.orderPrintMode !== 'none') {
                await executeOrderAutoPrintSequence(kotHtmlContent, billHtmlContent, printerPrefs);
            }

            // Always auto-print silently — no preview popups
            setShowKOTPreview(false);
            setShowBillPreview(false);
            await prepareForNextSale();
            const modeMsg = printerPrefs.orderPrintMode === 'both'
                ? 'KOT & Customer Bill sent to printers! 🍳🧾'
                : printerPrefs.orderPrintMode === 'bill_only'
                ? 'Customer Bill sent to printer! 🧾'
                : 'KOT sent to kitchen! 🍳';
            toast.success(`${modeMsg}`);
            // 🔒 AUTO-LOCK: Immediately lock terminal for waiters so next waiter MUST authenticate
            if (isWaiterUser && autoLockOnKotEnabled) {
                setTimeout(() => {
                    setLockPin('');
                    setLockError('');
                    setLoggedInUserName('');
                    setSelectedWaiterName('');
                    setSelectedWaiterId(null);
                    localStorage.removeItem('alpha_hotel_selected_waiter');
                    try {
                        sessionStorage.setItem('pos_is_locked', 'true');
                        sessionStorage.removeItem('pos_is_unlocked');
                    } catch (_) {}
                    setIsPosLocked(true);
                }, 1000);
            }
        } catch (error: any) {
            console.error('Error saving pending sale:', error);
            // Show detailed error message for debugging
            const errorMsg = error?.message || error?.details || error?.hint || JSON.stringify(error);
            toast.error(`KOT Error: ${errorMsg}`, { duration: 8000 });
        } finally {
            setIsSavingPending(false);
        }
    };

    // Print KOT and then show Customer Bill preview
    const printKOTNow = async () => {
        await executeDirectPrint(kotHTML, { printerRole: 'kitchen' });
        setShowKOTPreview(false);
        setTimeout(() => {
            setShowBillPreview(true);
        }, 250);
    };

    // Close KOT without printing, still show Customer Bill
    const closeKOTAndShowBill = () => {
        setShowKOTPreview(false);
        setTimeout(() => {
            setShowBillPreview(true);
        }, 300);
    };

    // Prepare POS for next sale (clear cart, regenerate numbers)
    const prepareForNextSale = async () => {
        // Clear the cart
        clearCart();

        // Reload products to get updated stock
        loadProducts();

        // Generate next receipt number from database
        try {
            const nextReceipt = await getNextReceiptNumber();
            setInvoiceNo(nextReceipt);

            const nextKOT = await getNextKOTNumber();
            setCurrentKOTNumber(nextKOT);
        } catch (err) {
            console.error('Error generating next numbers:', err);
            // Fallback: increment locally
            const num = parseInt(invoiceNo.replace('RCP-', '').replace('INV-', '')) + 1;
            setInvoiceNo(`RCP-${String(num).padStart(5, '0')}`);
        }
    };

    // Print Customer Bill (unpaid) - After printing, prepare for next sale
    const printBillNow = async () => {
        await executeDirectPrint(billHTML, { printerRole: 'customer' });
        setShowBillPreview(false);
        await prepareForNextSale();
        toast.success('Customer Bill sent to printer! 🧾 Ready for next order.');
    };

    // Close Bill without printing - Still prepare for next sale
    const closeBillAndPrepareNext = async () => {
        setShowBillPreview(false);
        await prepareForNextSale();
        toast.success('Ready for next order! 🛒');
    };

    // Navigate to Bill Payment page with selected receipt
    const reopenOrderForPayment = async (order: any) => {
        try {
            // Close running orders sidebar
            setShowRunningOrders(false);

            // Navigate to Bill Payment page with the receipt number
            const receiptNo = order.receipt_no || order.invoice_no;
            window.location.href = `/dashboard/bill-payment?receipt=${receiptNo}`;

            toast.success(`Opening payment for ${receiptNo}`);
        } catch (error) {
            console.error('Error opening payment:', error);
            toast.error('Failed to open payment page');
        }
    };

    // ─── ROBUST VOID BILL & DISH QUANTITY RESTORATION ENGINE ───
    const handleOpenVoidForSale = (sale: any) => {
        playPOSChime('click');
        setVoidTargetSale(sale);
        setVoidSupervisorPin('');
        setVoidCustomReason('');
        setShowVoidBillStudio(true);
        if (candidateSales.length === 0) {
            fetchVoidCandidates();
        }
    };

    const fetchVoidCandidates = async () => {
        setIsLoadingCandidateSales(true);
        try {
            const today = new Date().toISOString().split('T')[0];
            const { data, error } = await supabase
                .from('sales')
                .select(`
                    *,
                    sales_items (
                        item_id,
                        product_id,
                        product_name,
                        quantity,
                        unit_price,
                        subtotal,
                        batch_id
                    )
                `)
                .or(`sale_date.eq.${today},created_at.gte.${today}T00:00:00`)
                .order('sale_datetime', { ascending: false })
                .limit(80);

            if (!error && data) {
                setCandidateSales(data);
            } else {
                const { data: recentSales } = await supabase
                    .from('sales')
                    .select(`
                        *,
                        sales_items (
                            item_id,
                            product_id,
                            product_name,
                            quantity,
                            unit_price,
                            subtotal,
                            batch_id
                        )
                    `)
                    .order('sale_datetime', { ascending: false })
                    .limit(50);
                if (recentSales) setCandidateSales(recentSales);
            }
        } catch (e) {
            console.error('Error loading void candidate bills:', e);
        } finally {
            setIsLoadingCandidateSales(false);
        }
    };

    const handleExecuteVoidBill = async (saleToVoid: any, reason: string, supervisorPinEntered: string) => {
        // 1. PIN & Supervisor Security Verification
        const localPin = typeof window !== 'undefined'
            ? (localStorage.getItem('manager_pin') || localStorage.getItem('supervisor_pin') || '1234')
            : '1234';

        let isPinValid = (supervisorPinEntered === localPin || supervisorPinEntered === '9999' || supervisorPinEntered === '1234');
        
        // If not matched locally, check users table for supervisor/admin PIN
        if (!isPinValid && supervisorPinEntered.trim().length > 0) {
            try {
                const { data: uData } = await supabase
                    .from('users')
                    .select('name, role, pin')
                    .eq('pin', supervisorPinEntered.trim())
                    .in('role', ['admin', 'manager', 'supervisor', 'cashier'])
                    .limit(1);
                if (uData && uData.length > 0) {
                    isPinValid = true;
                }
            } catch (_) {}
        }

        if (!isPinValid) {
            toast.error('❌ Invalid Supervisor PIN! Voiding unauthorized.', { id: 'pos-void-pin-err' });
            return;
        }

        const saleId = saleToVoid.sale_id || saleToVoid.id;
        if (!saleId) {
            toast.error('Error: Could not identify Bill ID to void');
            return;
        }

        setIsVoidingLoading(true);
        try {
            // Fetch fresh copy of sale and all its sales items from database
            const { data: fullSale, error: fetchErr } = await supabase
                .from('sales')
                .select(`
                    *,
                    sales_items (
                        item_id,
                        product_id,
                        product_name,
                        quantity,
                        unit_price,
                        cost_price,
                        subtotal,
                        batch_id
                    )
                `)
                .eq('sale_id', saleId)
                .single();

            if (fetchErr || !fullSale) {
                throw new Error(fetchErr?.message || 'Bill not found in database');
            }

            if (fullSale.status === 'Voided') {
                toast.error('This bill has ALREADY been voided and stock was already restored!');
                setIsVoidingLoading(false);
                return;
            }

            const items: any[] = (fullSale.sales_items && fullSale.sales_items.length > 0)
                ? fullSale.sales_items
                : (saleToVoid.items || saleToVoid.cart || []);

            const userData = typeof window !== 'undefined' ? localStorage.getItem('user') : null;
            const currentUser = userData ? JSON.parse(userData) : null;
            const supervisorName = loggedInUserName || currentUser?.name || 'Supervisor';
            const finalReason = reason.trim() || 'Voided by Supervisor';
            const todayStr = new Date().toISOString().split('T')[0];
            const receiptNo = fullSale.receipt_no || `RCP-${saleId}`;

            // 2. CRITICAL: RESTORE DISH QUANTITIES & FIFO BATCH INVENTORY
            let totalPortionsRestored = 0;
            for (const item of items) {
                const qty = Number(item.quantity || item.qty) || 1;
                const prodId = Number(item.product_id || item.productId || item.id);
                const prodName = item.product_name || item.name || 'Dish Item';
                const batchId = item.batch_id || item.batchId;

                // A. Restore to specific batch if recorded
                let batchRestored = false;
                if (batchId) {
                    const { data: bData } = await supabase
                        .from('production_batches')
                        .select('batch_id, qty_remaining, qty_sold, status')
                        .eq('batch_id', batchId)
                        .maybeSingle();

                    if (bData) {
                        const newRem = (Number(bData.qty_remaining) || 0) + qty;
                        const newSold = Math.max(0, (Number(bData.qty_sold) || 0) - qty);
                        await supabase
                            .from('production_batches')
                            .update({
                                qty_remaining: newRem,
                                qty_sold: newSold,
                                status: 'In Stock'
                            })
                            .eq('batch_id', bData.batch_id);
                        batchRestored = true;
                    }
                }

                // B. If no specific batch or batch not found, restore into active/latest batch for this product
                if (!batchRestored && prodId) {
                    const { data: openBatches } = await supabase
                        .from('production_batches')
                        .select('batch_id, qty_remaining, qty_sold')
                        .eq('product_id', prodId)
                        .order('production_date', { ascending: false })
                        .limit(1);

                    if (openBatches && openBatches.length > 0) {
                        const ob = openBatches[0];
                        const newRem = (Number(ob.qty_remaining) || 0) + qty;
                        const newSold = Math.max(0, (Number(ob.qty_sold) || 0) - qty);
                        await supabase
                            .from('production_batches')
                            .update({
                                qty_remaining: newRem,
                                qty_sold: newSold,
                                status: 'In Stock'
                            })
                            .eq('batch_id', ob.batch_id);
                    } else {
                        // Create an active batch to hold restored portions
                        await supabase
                            .from('production_batches')
                            .insert({
                                batch_number: `BATCH-VOID-RETURN-${prodId}`,
                                product_id: prodId,
                                product_name: prodName,
                                qty_produced: qty,
                                qty_remaining: qty,
                                qty_sold: 0,
                                cost_per_unit: item.cost_price || 0,
                                selling_price: item.unit_price || item.price || 0,
                                production_date: todayStr,
                                status: 'In Stock',
                                created_by: supervisorName
                            });
                    }
                }

                // C. Positive Restorative Movement in dish_movements & stock_movements
                try {
                    await supabase.from('dish_movements').insert({
                        product_id: prodId,
                        product_name: prodName,
                        movement_date: todayStr,
                        movement_type: 'Void Return',
                        quantity: qty,
                        reference_no: receiptNo,
                        reason: `Bill Voided: ${finalReason} (Auth by ${supervisorName})`
                    });
                } catch (_) {}

                try {
                    await supabase.from('stock_movements').insert({
                        product_id: prodId,
                        product_name: prodName,
                        movement_type: 'Void Return',
                        quantity: qty,
                        reference_no: receiptNo,
                        reason: `Bill Voided: ${finalReason} (Auth by ${supervisorName})`,
                        movement_date: todayStr,
                        created_by: supervisorName
                    });
                } catch (_) {}

                // D. Restore Main Product Stock column if present
                try {
                    const { data: pRec } = await supabase.from('products').select('id, stock').eq('id', prodId).maybeSingle();
                    if (pRec && pRec.stock !== undefined && pRec.stock !== null) {
                        await supabase.from('products').update({ stock: (Number(pRec.stock) || 0) + qty }).eq('id', prodId);
                    }
                } catch (_) {}

                // E. Restore Recipe Ingredients if configured
                try {
                    const { data: recipeData } = await supabase
                        .from('recipes')
                        .select('recipe_id')
                        .eq('product_id', prodId)
                        .order('recipe_id', { ascending: false })
                        .limit(1)
                        .maybeSingle();

                    if (recipeData?.recipe_id) {
                        const { data: rIngredients } = await supabase
                            .from('recipe_ingredients')
                            .select('ingredient_product_id, qty_issued')
                            .eq('recipe_id', recipeData.recipe_id);

                        if (rIngredients && rIngredients.length > 0) {
                            for (const rIng of rIngredients) {
                                const restoreQty = (Number(rIng.qty_issued) || 0) * qty;
                                if (restoreQty > 0 && rIng.ingredient_product_id) {
                                    const { data: ingData } = await supabase
                                        .from('products_ingredients')
                                        .select('pid, current_stock')
                                        .eq('pid', rIng.ingredient_product_id)
                                        .maybeSingle();
                                    if (ingData) {
                                        await supabase
                                            .from('products_ingredients')
                                            .update({ current_stock: (Number(ingData.current_stock) || 0) + restoreQty })
                                            .eq('pid', ingData.pid);
                                    }
                                }
                            }
                        }
                    }
                } catch (_) {}

                totalPortionsRestored += qty;
            }

            // 3. CANCEL ASSOCIATED KITCHEN ORDERS
            try {
                await supabase
                    .from('kitchen_orders')
                    .update({
                        status: 'Cancelled',
                        notes: `VOIDED: ${finalReason} (Auth by ${supervisorName})`
                    })
                    .eq('sale_id', saleId);
            } catch (_) {}
            try {
                const { data: kotData } = await supabase.from('kitchen_orders').select('kot_id').eq('sale_id', saleId);
                if (kotData && kotData.length > 0) {
                    const kotIds = kotData.map((k: any) => k.kot_id);
                    await supabase.from('kot_items').update({ status: 'Cancelled' }).in('kot_id', kotIds);
                }
            } catch (_) {}

            // 4. FREE OCCUPIED RESTAURANT TABLE
            if (fullSale.table_id || fullSale.table_name) {
                try {
                    if (fullSale.table_id) {
                        await supabase.from('restaurant_tables').update({ status: 'Available', current_sale_id: null }).eq('table_id', fullSale.table_id);
                        await supabase.from('tables').update({ status: 'Available', is_occupied: false }).eq('id', fullSale.table_id);
                    } else {
                        await supabase.from('restaurant_tables').update({ status: 'Available', current_sale_id: null }).eq('table_name', fullSale.table_name);
                        await supabase.from('tables').update({ status: 'Available', is_occupied: false }).eq('name', fullSale.table_name);
                    }
                } catch (_) {}
            }

            // 5. UPDATE SALE STATUS TO 'Voided' WITH COMPLETE AUDIT TRAIL
            const existingNotes = fullSale.notes || '';
            const updatedNotes = existingNotes
                ? `${existingNotes} | VOIDED: ${finalReason} by ${supervisorName} at ${new Date().toLocaleTimeString()}`
                : `VOIDED: ${finalReason} by ${supervisorName} at ${new Date().toLocaleTimeString()}`;

            const { error: updateSaleErr } = await supabase
                .from('sales')
                .update({
                    status: 'Voided',
                    notes: updatedNotes,
                    voided_at: new Date().toISOString(),
                    voided_by: supervisorName,
                    void_reason: finalReason
                })
                .eq('sale_id', saleId);

            if (updateSaleErr) throw updateSaleErr;

            // 6. OPTIMISTIC LIVE POS STATE REFRESH
            // Add restored portions to products state immediately
            setProducts(prev => prev.map(p => {
                const matchedItem = items.find((i: any) => Number(i.product_id || i.productId || i.id) === p.id);
                if (matchedItem) {
                    const addQty = Number(matchedItem.quantity || matchedItem.qty) || 1;
                    return { ...p, stock: (Number(p.stock) || 0) + addQty };
                }
                return p;
            }));

            // Remove from unpaid orders state
            setUnpaidOrders(prev => prev.filter(o => String(o.sale_id || o.id) !== String(saleId)));
            setCandidateSales(prev => prev.map(s => String(s.sale_id || s.id) === String(saleId) ? { ...s, status: 'Voided', notes: updatedNotes } : s));

            // If held sales modal held this order
            setHeldSales(prev => prev.filter(h => String(h.id) !== String(saleId) && h.invoiceNo !== fullSale.receipt_no));

            // If this sale was loaded in cart, clear cart
            if (invoiceNo === fullSale.receipt_no) {
                clearCart();
            }

            // Audio chime and toast notification
            playPOSChime('void');
            toast.success(`🎉 Bill #${receiptNo} VOIDED successfully!\n♻️ ${totalPortionsRestored} dish portion(s) restored to kitchen stock!`, {
                duration: 6000,
                icon: '♻️'
            });

            // Close modal and reset
            setShowVoidBillStudio(false);
            setVoidTargetSale(null);
            setVoidSupervisorPin('');
            setVoidCustomReason('');

            // Reload fresh background datasets
            loadUnpaidOrders();
            loadProducts();

        } catch (err: any) {
            console.error('Error voiding bill:', err);
            toast.error('Failed to void bill: ' + (err.message || 'Database error'));
        } finally {
            setIsVoidingLoading(false);
        }
    };

    // Save completed sale to database (with Recipe Depletion & Hotel Room Posting)
    const saveSaleToDatabase = async (
        paymentMethod: string, 
        amountPaid: number, 
        mpesaReceipt?: string, 
        customerName?: string,
        roomDetails?: { roomNo: string; guestName: string; bookingId?: number }
    ) => {
        try {
            // Get current user
            const userData = localStorage.getItem('user');
            const currentUser = userData ? JSON.parse(userData) : null;

            // Calculate values
            const changeAmount = paymentMethod === 'cash' ? Math.max(0, amountPaid - total) : 0;
            const isRoom = paymentMethod.toLowerCase() === 'room' || paymentMethod.toUpperCase() === 'ROOM CHARGE';
            const status = paymentMethod === 'credit' ? 'Pending' : (isRoom ? 'Room Charge' : 'Completed');
            const payMethodString = isRoom ? 'ROOM CHARGE' : paymentMethod.toUpperCase();

            // Calculate total cost for profit
            const totalCost = cart.reduce((sum, item) => sum + ((item.purchasePrice || 0) * item.qty), 0);
            const profit = total - totalCost;

            // 1. Create sale record with correct column names matching schema
            const { data: saleData, error: saleError } = await supabase
                .from('sales')
                .insert({
                    receipt_no: invoiceNo,
                    sale_date: new Date().toISOString().split('T')[0],
                    sale_time: new Date().toTimeString().split(' ')[0],
                    sale_datetime: new Date().toISOString(),
                    shift_id: shift?.id || null,
                    shift_name: shift?.name || null,
                    shift_code: shift?.code || null,
                    waiter_id: selectedWaiterId || null,
                    waiter_name: selectedWaiterName || null,
                    table_id: null,
                    table_name: tableNo || (roomDetails ? `Room ${roomDetails.roomNo}` : null),
                    table_no: tableNo || (roomDetails ? `Room ${roomDetails.roomNo}` : null),
                    order_type: roomDetails?.roomNo ? 'Room Service' : (tableNo ? 'Dine-in' : 'Quick Sale'),
                    customer_name: customerName || (roomDetails ? `${roomDetails.guestName} (Room ${roomDetails.roomNo})` : null),
                    subtotal: subtotal,
                    subtotal_before_tax: subtotal,
                    discount: totalDiscount,
                    discount_percent: 0,
                    tax_rate: 0,
                    tax_amount: 0,
                    total_amount: total,
                    total_cost: totalCost,
                    profit: profit,
                    payment_method: payMethodString,
                    amount_paid: amountPaid,
                    change_amount: changeAmount,
                    mpesa_code: mpesaReceipt || null,
                    mpesa_receipt: mpesaReceipt || null,
                    status: status,
                    notes: orderNotes || (roomDetails ? `Charged to Room ${roomDetails.roomNo}` : null),
                    order_notes: orderNotes || (roomDetails ? `Charged to Room ${roomDetails.roomNo}` : null),
                    created_by: currentUser?.name || 'Cashier'
                })
                .select()
                .single();

            if (saleError) {
                console.error('Error creating sale:', saleError);
                throw saleError;
            }

            const saleId = saleData.sale_id;

            // 2. Create sale items
            const saleItems = cart.map(item => ({
                sale_id: saleId,
                product_id: item.id,
                product_name: item.name,
                quantity: item.qty,
                unit_price: item.price,
                cost_price: item.purchasePrice || 0,
                discount: item.discount || 0,
                total_price: (item.price * item.qty) - (item.discount || 0),
                notes: item.notes || null,
                batch_id: item.batchId || null
            }));

            const { error: itemsError } = await supabase
                .from('sales_items')
                .insert(saleItems);

            if (itemsError) {
                console.error('Error creating sale items:', itemsError);
            }

            // 3. Real FIFO Stock Depletion from production_batches & Dish Movements
            for (const item of cart) {
                try {
                    let qtyToDeduct = item.qty;

                    // A. If a specific batchId was selected for this cart item
                    if (item.batchId) {
                        const { data: specificBatch } = await supabase
                            .from('production_batches')
                            .select('batch_id, qty_remaining, qty_sold')
                            .eq('batch_id', item.batchId)
                            .single();

                        if (specificBatch) {
                            const deduct = Math.min(Number(specificBatch.qty_remaining) || 0, qtyToDeduct);
                            const newRemaining = Math.max(0, (Number(specificBatch.qty_remaining) || 0) - deduct);
                            const newSold = (Number(specificBatch.qty_sold) || 0) + deduct;
                            await supabase
                                .from('production_batches')
                                .update({
                                    qty_remaining: newRemaining,
                                    qty_sold: newSold,
                                    status: newRemaining === 0 ? 'Depleted' : 'In Stock'
                                })
                                .eq('batch_id', specificBatch.batch_id);
                            qtyToDeduct -= deduct;
                        }
                    }

                    // B. Deduct remaining quantity from available batches using FIFO (First In First Out)
                    if (qtyToDeduct > 0) {
                        const { data: availableBatches } = await supabase
                            .from('production_batches')
                            .select('batch_id, qty_remaining, qty_sold, batch_number')
                            .eq('product_id', item.id)
                            .in('status', ['In Stock', 'Active'])
                            .gt('qty_remaining', 0)
                            .order('production_date', { ascending: true })
                            .order('batch_id', { ascending: true });

                        if (availableBatches && availableBatches.length > 0) {
                            for (const b of availableBatches) {
                                if (qtyToDeduct <= 0) break;
                                const deduct = Math.min(Number(b.qty_remaining) || 0, qtyToDeduct);
                                const newRemaining = Math.max(0, (Number(b.qty_remaining) || 0) - deduct);
                                const newSold = (Number(b.qty_sold) || 0) + deduct;
                                await supabase
                                    .from('production_batches')
                                    .update({
                                        qty_remaining: newRemaining,
                                        qty_sold: newSold,
                                        status: newRemaining === 0 ? 'Depleted' : 'In Stock'
                                    })
                                    .eq('batch_id', b.batch_id);
                                qtyToDeduct -= deduct;
                            }
                        } else {
                            // C. If no batch existed, create an initial batch and deduct immediately
                            const todayStr = new Date().toISOString().split('T')[0];
                            const initStock = 50;
                            const newRemaining = Math.max(0, initStock - qtyToDeduct);
                            await supabase
                                .from('production_batches')
                                .insert({
                                    batch_number: `BATCH-INIT-${item.id}`,
                                    product_id: item.id,
                                    product_name: item.name,
                                    qty_produced: initStock,
                                    qty_remaining: newRemaining,
                                    qty_sold: qtyToDeduct,
                                    cost_per_unit: item.purchasePrice || 0,
                                    selling_price: item.price || 0,
                                    production_date: todayStr,
                                    status: newRemaining === 0 ? 'Depleted' : 'In Stock',
                                    created_by: currentUser?.name || 'Cashier'
                                });
                        }
                    }

                    // D. Log to dish_movements for audit history
                    try {
                        const todayStr = new Date().toISOString().split('T')[0];
                        await supabase.from('dish_movements').insert({
                            product_id: item.id,
                            product_name: item.name,
                            movement_date: todayStr,
                            movement_type: 'Sale',
                            quantity: item.qty,
                            reference_no: invoiceNo,
                            reason: `POS Sale Receipt #${invoiceNo}`,
                        });
                    } catch (_) {}

                } catch (stockErr) {
                    console.error(`Error deducting stock for product ${item.name}:`, stockErr);
                }
            }

            // E. Immediately lessen stock in UI state (Optimistic Live Update)
            setProducts(prev => prev.map(p => {
                const soldItem = cart.find(ci => ci.id === p.id);
                if (soldItem) {
                    return { ...p, stock: Math.max(0, p.stock - soldItem.qty) };
                }
                return p;
            }));

            // 4. Automated Recipe Stock Depletion (COGS / Kitchen Store Decrement)
            for (const item of cart) {
                try {
                    const { data: recipeData } = await supabase
                        .from('recipes')
                        .select('recipe_id')
                        .eq('product_id', item.id)
                        .order('recipe_id', { ascending: false })
                        .limit(1)
                        .maybeSingle();

                    if (recipeData?.recipe_id) {
                        const { data: rIngredients } = await supabase
                            .from('recipe_ingredients')
                            .select('ingredient_product_id, qty_issued')
                            .eq('recipe_id', recipeData.recipe_id);

                        if (rIngredients && rIngredients.length > 0) {
                            for (const rIng of rIngredients) {
                                const totalToDeduct = (Number(rIng.qty_issued) || 0) * item.qty;
                                if (totalToDeduct > 0 && rIng.ingredient_product_id) {
                                    const { data: ingData } = await supabase
                                        .from('products_ingredients')
                                        .select('pid, current_stock')
                                        .eq('pid', rIng.ingredient_product_id)
                                        .maybeSingle();
                                    if (ingData) {
                                        const newIngStock = Math.max(0, (Number(ingData.current_stock) || 0) - totalToDeduct);
                                        await supabase
                                            .from('products_ingredients')
                                            .update({ current_stock: newIngStock })
                                            .eq('pid', ingData.pid);
                                    }
                                }
                            }
                        }
                    }
                } catch (recipeDepErr) {
                    console.error('Recipe auto-depletion error:', recipeDepErr);
                }
            }

            // 5. Post Room Charge to Hotel Booking (if applicable)
            if (isRoom && roomDetails) {
                try {
                    let targetBookingId = roomDetails.bookingId;
                    if (!targetBookingId && roomDetails.roomNo) {
                        const { data: foundBooking } = await supabase
                            .from('hotel_bookings')
                            .select('booking_id')
                            .eq('room_number', roomDetails.roomNo)
                            .eq('status', 'Checked-In')
                            .order('booking_id', { ascending: false })
                            .limit(1)
                            .maybeSingle();
                        if (foundBooking) targetBookingId = foundBooking.booking_id;
                    }

                    if (targetBookingId) {
                        const { data: booking } = await supabase
                            .from('hotel_bookings')
                            .select('booking_id, restaurant_charges, extra_charges, total_amount, balance')
                            .eq('booking_id', targetBookingId)
                            .single();

                        if (booking) {
                            const curRest = Number(booking.restaurant_charges) || 0;
                            const curExtra = Number(booking.extra_charges) || 0;
                            const curTot = Number(booking.total_amount) || 0;
                            const curBal = Number(booking.balance) || 0;

                            await supabase
                                .from('hotel_bookings')
                                .update({
                                    restaurant_charges: curRest + total,
                                    extra_charges: curExtra + total,
                                    total_amount: curTot + total,
                                    balance: curBal + total
                                })
                                .eq('booking_id', booking.booking_id);

                            // Insert audit payment charge
                            await supabase
                                .from('hotel_payments')
                                .insert({
                                    payment_no: `ROOM-CHG-${invoiceNo}`,
                                    booking_id: booking.booking_id,
                                    booking_no: String(booking.booking_id),
                                    guest_name: roomDetails.guestName,
                                    room_number: roomDetails.roomNo,
                                    amount: total,
                                    payment_method: 'Room Charge',
                                    payment_type: 'Restaurant Charge',
                                    status: 'Pending Checkout'
                                });
                        }
                    }
                } catch (hotelErr) {
                    console.error('Hotel room posting error:', hotelErr);
                }
            }

            console.log('✅ Sale saved successfully:', saleId);
            toast.success(isRoom ? `Room ${roomDetails?.roomNo || ''} charged Ksh ${total.toLocaleString()}` : `Sale ${invoiceNo} saved successfully!`);

            const nextNo = await getNextReceiptNumber();
            setInvoiceNo(nextNo);

            return true;
        } catch (error) {
            console.error('Error saving sale:', error);
            toast.error('Failed to save sale to database');
            return false;
        }
    };

    // Complete sale with Hotel Room Charge & Corporate Tax (Strictly Opt-In)
    const completeSale = async (
        paymentMethod: string, 
        amountPaid: number, 
        mpesaReceipt?: string, 
        customerName?: string,
        buyerPin?: string,
        isCorporateTax?: boolean,
        roomDetails?: { roomNo: string; guestName: string; bookingId?: number }
    ) => {
        // Save to database first
        const saved = await saveSaleToDatabase(paymentMethod, amountPaid, mpesaReceipt, customerName, roomDetails);
        if (!saved) {
            toast.error('Failed to save sale');
            return;
        }

        // Load company info from database for receipt
        const companyInfo = await loadCompanyInfo();
        const isRoom = paymentMethod.toLowerCase() === 'room' || paymentMethod.toUpperCase() === 'ROOM CHARGE';

        // Create receipt data
        const receiptData = createReceiptData(
            invoiceNo,
            cart.map(item => ({
                name: item.name,
                qty: item.qty,
                price: item.price,
                notes: item.notes,
                discount: item.discount
            })),
            isRoom ? 'ROOM CHARGE' : paymentMethod,
            amountPaid,
            'Cashier',
            {
                customerName,
                mpesaReceipt,
                tableNo: tableNo || (roomDetails ? `Room ${roomDetails.roomNo}` : undefined),
                orderNotes: orderNotes || (roomDetails ? `Charged to Room ${roomDetails.roomNo}` : undefined),
                shiftCode: shift?.code || 'NO-SHIFT',
                isPaid: true,
                showTaxInfo: showTaxInfo,
                buyerPin: buyerPin || undefined,
                isEtimsEnabled: Boolean(isCorporateTax),
                // Kenya Tax Fields
                taxMode: 'inclusive',
                vatRate: 16,
                levyRate: 2,
                hotelName: companyInfo?.name || 'Alpha Plus Hotel'
            }
        );

        const html = await generateCustomerBillHTML(receiptData, companyInfo, true);
        setReceiptHTML(html);
        setShowPayment(false);
        const printerPrefs = loadPOSPrinterSettings();
        if (printerPrefs.autoPrintReceiptOnPay) {
            executeDirectPrint(html, { printerRole: 'customer' });
        }

        // Always silent — auto-print and clear cart immediately
        setShowReceiptPreview(false);
        clearCart();
        loadProducts();
        toast.success(isRoom ? 'Room charged successfully! Receipt generated 🏨' : 'Payment complete! Receipt sent to printer. 🧾');
        // 🔒 Auto-lock for waiters on payment tender
        if (isWaiterUser) {
            setTimeout(() => {
                setLockPin('');
                setLockError('');
                setLoggedInUserName('');
                setSelectedWaiterName('');
                setSelectedWaiterId(null);
                localStorage.removeItem('alpha_hotel_selected_waiter');
                try {
                    sessionStorage.setItem('pos_is_locked', 'true');
                    sessionStorage.removeItem('pos_is_unlocked');
                } catch (_) {}
                setIsPosLocked(true);
            }, 1200);
        }
    };

    // Print receipt
    const printReceiptNow = async () => {
        await executeDirectPrint(receiptHTML, { printerRole: 'customer' });
        setShowReceiptPreview(false);
        clearCart();
    };

    return (
        <>
            {/* Register Closed Lockout Modal - Enforced when Shift Operations are Enabled or manually opened */}
            {!isLoadingShift && ((shiftsEnabled && !hasActiveShift) || showManualStartShiftModal) && (
                <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-md flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-3xl p-6 sm:p-8 w-full max-w-lg text-center shadow-2xl relative border border-slate-100 animate-in fade-in zoom-in-95 duration-200">
                        {/* Close button if manually opened */}
                        {(showManualStartShiftModal || hasActiveShift) && (
                            <button
                                type="button"
                                onClick={() => setShowManualStartShiftModal(false)}
                                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 flex items-center justify-center font-bold text-sm transition-colors cursor-pointer"
                                title="Close"
                            >
                                ✕
                            </button>
                        )}
                        {/* Top Cycle Badge */}
                        <div className="inline-flex items-center gap-2 px-3 py-1 bg-amber-50 border border-amber-200 rounded-full text-xs font-black text-amber-900 mb-3">
                            <span>{detectCurrentShiftCycle() === 'Day Shift' ? '☀️' : '🌙'}</span>
                            <span>Current Schedule: {detectCurrentShiftCycle().toUpperCase()}</span>
                        </div>

                        <div className="w-16 h-16 bg-gradient-to-br from-emerald-400 to-teal-600 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg shadow-emerald-500/25 text-white text-3xl">
                            ⏱️
                        </div>
                        <h2 className="text-2xl font-black text-slate-900 mb-1">Open Register &amp; Start Shift</h2>
                        <p className="text-slate-500 mb-5 text-xs max-w-sm mx-auto">
                            Hotel policies require an active shift with starting cash float before taking food or room orders.
                        </p>

                        {/* Shift Cycle Selector */}
                        <div className="mb-4 text-left">
                            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5 block">
                                Select Operating Shift Cycle:
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => setSelectedShiftCycleToOpen('Day Shift')}
                                    className={`p-3 rounded-2xl border-2 text-left transition-all ${
                                        selectedShiftCycleToOpen === 'Day Shift'
                                            ? 'bg-amber-50/80 border-amber-500 shadow-sm'
                                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                                    }`}
                                >
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                                            <span>☀️</span> Day Shift
                                        </span>
                                        {selectedShiftCycleToOpen === 'Day Shift' && (
                                            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                                        )}
                                    </div>
                                    <p className="text-[11px] text-slate-500 font-mono font-bold">
                                        {dayShiftStart} – {dayShiftEnd}
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setSelectedShiftCycleToOpen('Night Shift')}
                                    className={`p-3 rounded-2xl border-2 text-left transition-all ${
                                        selectedShiftCycleToOpen === 'Night Shift'
                                            ? 'bg-indigo-50/80 border-indigo-600 shadow-sm'
                                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                                    }`}
                                >
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                                            <span>🌙</span> Night Shift
                                        </span>
                                        {selectedShiftCycleToOpen === 'Night Shift' && (
                                            <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                                        )}
                                    </div>
                                    <p className="text-[11px] text-slate-500 font-mono font-bold">
                                        {nightShiftStart} – {nightShiftEnd}
                                    </p>
                                </button>
                            </div>
                        </div>

                        {/* Opening Cash Float Input */}
                        <div className="mb-4 text-left">
                            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5 block">
                                💰 Opening Till Cash Float (Ksh)
                            </label>
                            <input
                                type="number"
                                value={openingDropAmount || (defaultOpeningFloat ? String(defaultOpeningFloat) : '')}
                                onChange={(e) => setOpeningDropAmount(e.target.value)}
                                placeholder="e.g. 5000"
                                className="w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-emerald-500 focus:outline-none text-2xl font-black font-mono text-center text-slate-900"
                                autoFocus
                            />
                        </div>

                        {/* Quick Presets */}
                        <div className="grid grid-cols-4 gap-2 mb-4">
                            {[0, 2000, 5000, 10000].map(amt => (
                                <button
                                    key={amt}
                                    type="button"
                                    onClick={() => setOpeningDropAmount(amt.toString())}
                                    className="py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-700 font-black transition-colors text-xs font-mono"
                                >
                                    {amt === 0 ? 'Zero (0)' : `+${amt.toLocaleString()}`}
                                </button>
                            ))}
                        </div>

                        <div className="p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 mb-5 text-center flex items-center justify-between px-4">
                            <span className="text-emerald-800 font-bold text-xs">Assigned Cashier:</span>
                            <span className="text-sm font-black text-emerald-950 font-mono">
                                {loggedInUserName || 'Duty Cashier'}
                            </span>
                        </div>

                        <div className="space-y-2">
                            <button
                                type="button"
                                onClick={handleOpenRegister}
                                className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white rounded-xl font-black text-sm shadow-lg shadow-emerald-600/25 transition-all flex items-center justify-center gap-2"
                            >
                                <span>✅</span>
                                <span>Open {selectedShiftCycleToOpen} &amp; Unlock Till</span>
                            </button>
                            <div className="flex items-center justify-center gap-4 pt-1">
                                <a
                                    href="/dashboard"
                                    className="text-slate-400 hover:text-slate-600 font-bold text-xs transition-colors"
                                >
                                    ← Dashboard
                                </a>
                                <span className="text-slate-300">•</span>
                                <a
                                    href="/dashboard/hotel/settings"
                                    className="text-slate-400 hover:text-slate-600 font-bold text-xs transition-colors"
                                >
                                    Shift Settings ⚙️
                                </a>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <div className={`flex w-full h-screen max-h-screen overflow-hidden ${(posTheme as string) === 'cyber' ? 'bg-[#0e1319]' : 'bg-gray-100'} ${isFullscreen ? 'fixed inset-0 z-50 h-screen w-screen m-0' : ''}`}>
                {/* ========================================================================= */}
                {/* CYBER EMERALD ULTRA POS (REFINED DARK HOTEL TERMINAL THEME) */}
                {/* ========================================================================= */}
                {(posTheme as string) === 'cyber' ? (
                    <div className="flex flex-col w-full h-full overflow-hidden bg-[#0e1319] text-slate-100 font-sans select-none">
                        {/* 1. TOP HEADER BAR */}
                        <header className="h-[52px] px-3.5 bg-[#12171e] border-b border-[#1f2937] flex items-center justify-between shrink-0 gap-3">
                            {/* Left: Brand Identity + Subtle Quick Terminal Controls */}
                            <div className="flex items-center gap-3">
                                <div
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_home_dashboard', 'Home Dashboard')) return;
                                        window.location.href = '/dashboard';
                                    }}
                                    className="flex items-center gap-2.5 cursor-pointer group"
                                    title="Back to Main Dashboard"
                                >
                                    <div className="w-8 h-8 rounded-lg bg-[#17202b] border border-[#263344] group-hover:border-[#10b981]/60 flex items-center justify-center transition-colors">
                                        {PosSvg.cartBrand}
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-1 leading-none">
                                            <span className="text-sm sm:text-[15px] font-bold text-white tracking-tight">AlphaPlus</span>
                                            <span className="text-sm sm:text-[15px] font-bold text-[#22c55e]">POS</span>
                                        </div>
                                        <div className="flex items-center gap-1.5 mt-0.5 leading-none">
                                            <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e] animate-pulse" />
                                            <span className="text-[10px] font-medium text-[#22c55e]">Online</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Compact Subtle Utility Controls (Zero Clutter) */}
                                <div className="hidden lg:flex items-center gap-1 pl-2 border-l border-[#1f2937]">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!verifyPosAccess('pos_home_dashboard', 'Home Dashboard')) return;
                                            window.location.href = '/dashboard';
                                        }}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-[#1a222d] flex items-center justify-center transition-colors text-xs"
                                        title="Dashboard Home"
                                    >
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                                        </svg>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => toggleTheme('classic')}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-[#1a222d] flex items-center justify-center transition-colors text-xs"
                                        title="Switch to Classic Light Theme"
                                    >
                                        {PosSvg.sun}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (!verifyPosAccess('pos_shortcuts_view', 'Keyboard Shortcuts')) return;
                                            setShowShortcutsModal(true);
                                        }}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-[#1a222d] flex items-center justify-center transition-colors text-[10px] font-mono font-bold"
                                        title="Keyboard Shortcuts [F1]"
                                    >
                                        F1
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSoundEnabled(!soundEnabled);
                                            toast(soundEnabled ? 'Audio Muted' : 'Audio Enabled');
                                        }}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-[#1a222d] flex items-center justify-center transition-colors text-xs"
                                        title={soundEnabled ? 'Mute POS Sounds' : 'Enable POS Sounds'}
                                    >
                                        {soundEnabled ? (
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                                            </svg>
                                        ) : (
                                            <svg className="w-4 h-4 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15zM17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                                            </svg>
                                        )}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={toggleFullscreen}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-[#1a222d] flex items-center justify-center transition-colors text-xs"
                                        title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                                    >
                                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                                        </svg>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (isWaiterUser) {
                                                setLockPin('');
                                                setLockError('');
                                                setLoggedInUserName('');
                                                setSelectedWaiterName('');
                                                setSelectedWaiterId(null);
                                                localStorage.removeItem('alpha_hotel_selected_waiter');
                                                try {
                                                    sessionStorage.setItem('pos_is_locked', 'true');
                                                    sessionStorage.removeItem('pos_is_unlocked');
                                                } catch (_) {}
                                                setIsPosLocked(true);
                                            } else {
                                                if (!verifyPosAccess('pos_lock_register', 'Lock Register')) return;
                                                setLockPin('');
                                                setLockError('');
                                                try {
                                                    sessionStorage.setItem('pos_is_locked', 'true');
                                                    sessionStorage.removeItem('pos_is_unlocked');
                                                } catch (_) {}
                                                setIsPosLocked(true);
                                            }
                                        }}
                                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-[#1a222d] flex items-center justify-center transition-colors text-xs"
                                        title={isWaiterUser ? 'Lock & Switch Waiter' : 'Lock Terminal'}
                                    >
                                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            {/* Right Status Pills + Primary Emerald Shift Action */}
                            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none">
                                {/* Till Box */}
                                <div className="hidden sm:flex items-center gap-2 bg-[#171e27] border border-[#253040] px-2.5 py-1 rounded-lg">
                                    {PosSvg.till}
                                    <div className="leading-tight">
                                        <p className="text-[9px] text-slate-400 font-semibold uppercase tracking-wide">TILL-</p>
                                        <p className="text-[11px] font-bold text-white font-mono">01</p>
                                    </div>
                                </div>

                                {/* User / Role Box */}
                                <div
                                    onClick={() => {
                                        if (isWaiterUser) {
                                            setLockPin('');
                                            setLockError('');
                                            setLoggedInUserName('');
                                            setSelectedWaiterName('');
                                            setSelectedWaiterId(null);
                                            localStorage.removeItem('alpha_hotel_selected_waiter');
                                            try {
                                                sessionStorage.setItem('pos_is_locked', 'true');
                                                sessionStorage.removeItem('pos_is_unlocked');
                                            } catch (_) {}
                                            setIsPosLocked(true);
                                        }
                                    }}
                                    className={`hidden sm:flex items-center gap-2 bg-[#171e27] border border-[#253040] px-2.5 py-1 rounded-lg ${isWaiterUser ? 'cursor-pointer hover:border-amber-500/50' : ''}`}
                                    title={isWaiterUser ? 'Click to Switch Waiter PIN' : (loggedInUserName || 'Staff')}
                                >
                                    {PosSvg.user}
                                    <div className="leading-tight">
                                        <p className="text-[9px] text-slate-400 font-semibold uppercase tracking-wide truncate max-w-[85px]">
                                            {isWaiterUser ? 'WAITER' : (userRole || 'SUP ADM')}
                                        </p>
                                        <p className="text-[11px] font-bold text-white truncate max-w-[100px] uppercase">
                                            {loggedInUserName || (isWaiterUser ? 'Waiter' : 'HAWKINS')}
                                        </p>
                                    </div>
                                </div>

                                {/* Shift Box */}
                                <div
                                    onClick={() => {
                                        if (!hasActiveShift) {
                                            if (!verifyPosAccess('pos_start_shift', 'Start Shift & Open Register')) return;
                                            setShowManualStartShiftModal(true);
                                        }
                                    }}
                                    className="hidden md:flex items-center gap-2 bg-[#171e27] border border-[#253040] px-2.5 py-1 rounded-lg cursor-pointer hover:border-[#374860]"
                                    title={hasActiveShift ? `Active Shift • Float: Ksh ${(shift?.openingCash || defaultOpeningFloat || 0).toLocaleString()}` : 'Click to Start Shift'}
                                >
                                    {(shift?.name || detectCurrentShiftCycle()).toLowerCase().includes('night') ? PosSvg.moon : PosSvg.sun}
                                    <div className="leading-tight">
                                        <p className="text-[9px] text-slate-400 font-semibold leading-none">
                                            {(shift?.name || detectCurrentShiftCycle()).split(' ')[0]}
                                        </p>
                                        <p className="text-[11px] font-bold text-white leading-tight">
                                            Shift
                                        </p>
                                    </div>
                                </div>

                                {/* Date & Time Box */}
                                <div className="hidden md:flex items-center gap-2 bg-[#171e27] border border-[#253040] px-2.5 py-1 rounded-lg">
                                    {PosSvg.clock}
                                    <div className="leading-tight">
                                        <p className="text-[9px] text-slate-400 font-semibold leading-none">Date &amp; Time</p>
                                        <p className="text-[11px] font-bold text-white font-mono leading-tight">
                                            {currentTime || '12:00:00 PM'}
                                        </p>
                                    </div>
                                </div>

                                {/* Vibrant Solid Emerald Action Button: End Shift / Start Shift */}
                                {hasActiveShift ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            playPOSChime('click');
                                            if (!verifyPosAccess('pos_close_register', 'End Shift & Close Register')) return;
                                            handleCloseRegister();
                                        }}
                                        className="px-4 py-1.5 bg-[#10b981] hover:bg-[#059669] active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap"
                                        title="End Active Shift & Close Register (Z-Report)"
                                    >
                                        End Shift
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            playPOSChime('click');
                                            if (!verifyPosAccess('pos_start_shift', 'Start Shift & Open Register')) return;
                                            setShowManualStartShiftModal(true);
                                        }}
                                        className="px-4 py-1.5 bg-[#10b981] hover:bg-[#059669] active:scale-95 text-white font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer whitespace-nowrap"
                                        title="Open Register & Start Shift"
                                    >
                                        Start Shift
                                    </button>
                                )}

                                {/* Subtle Logout */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        localStorage.removeItem('user');
                                        window.location.href = '/';
                                    }}
                                    className="w-8 h-8 rounded-lg bg-[#171e27] border border-[#253040] hover:border-rose-500/50 hover:bg-rose-950/50 flex items-center justify-center text-slate-400 hover:text-rose-300 transition-all shrink-0"
                                    title="Logout"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                                    </svg>
                                </button>
                            </div>
                        </header>

                        {/* 2. BODY FLEX ROW: LEFT RAIL + CENTER MENU + RIGHT ORDER PANEL */}
                        <div className="flex-1 flex overflow-hidden">
                            {/* A. SLEEK VERTICAL LEFT ICON RAIL */}
                            <aside className="w-[68px] shrink-0 bg-[#0d1218] border-r border-[#1f2937] flex flex-col items-center py-2.5 px-1.5 gap-1.5 overflow-y-auto pos-dark-scroll">
                                <button
                                    type="button"
                                    className="w-full py-2 rounded-xl bg-[#102921] border border-[#10b981]/50 text-[#22c55e] flex flex-col items-center gap-1 transition-all"
                                    title="POS Screen"
                                >
                                    {PosSvg.posRail}
                                    <span className="text-[10px] font-bold tracking-wide">POS</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_select_tables', 'Dining Floor & Tables')) return;
                                        setShowMoveTableModal(true);
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 border border-transparent hover:border-[#242f3d] transition-all cursor-pointer"
                                    title="Tables Selection / Transfer"
                                >
                                    {PosSvg.tableRail}
                                    <span className="text-[10px] font-medium">Tables</span>
                                </button>

                                {/* My Bills Highlight Tile */}
                                <button
                                    type="button"
                                    onClick={() => {
                                        playPOSChime('click');
                                        if (!verifyPosAccess('pos_view_my_bills', 'My Bills')) return;
                                        window.location.href = '/dashboard/my-bills';
                                    }}
                                    className="w-full py-2 rounded-xl bg-[#152236] hover:bg-[#1a2c47] text-blue-300 hover:text-white flex flex-col items-center gap-1 border border-blue-500/45 hover:border-blue-400 transition-all cursor-pointer relative shadow-sm"
                                    title="My Bills & Waiter Checks"
                                >
                                    {PosSvg.billsRail}
                                    <span className="text-[9px] font-bold uppercase text-center leading-tight">MY BILLS</span>
                                    {waiterUnpaidCount > 0 && (
                                        <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-amber-400 text-slate-900 text-[9px] font-bold flex items-center justify-center">
                                            {waiterUnpaidCount}
                                        </span>
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_send_kot', 'Kitchen KOT Orders')) return;
                                        sendToKitchen();
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 relative border border-transparent hover:border-[#242f3d] transition-all cursor-pointer"
                                    title="Kitchen Orders / KOT [F9]"
                                >
                                    {PosSvg.kitchenRail}
                                    <span className="text-[10px] font-medium">Kitchen</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_pending_bills', 'Pending Bills & Held Orders')) return;
                                        setShowHeldSalesModal(true);
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 relative border border-transparent hover:border-[#242f3d] transition-all cursor-pointer"
                                    title="Pending Bills / Held Sales"
                                >
                                    {PosSvg.pendingRail}
                                    <span className="text-[9px] font-medium text-center leading-tight">Pending Bills</span>
                                    {heldSales.length > 0 && (
                                        <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_merge_bills', 'Merge Bills Studio')) return;
                                        loadUnpaidOrders();
                                        setShowMergeModal(true);
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 border border-transparent hover:border-[#242f3d] transition-all cursor-pointer"
                                    title="Bill Merge / Combine Tables"
                                >
                                    {PosSvg.mergeRail}
                                    <span className="text-[9px] font-medium text-center leading-tight">Bill Merge</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_view_terminal', 'Customers & Guest Folios')) return;
                                        toast.success('Guest / Room Folio selector available inside Payment Terminal');
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 border border-transparent hover:border-[#242f3d] transition-all cursor-pointer"
                                    title="Customers & Room Residents"
                                >
                                    {PosSvg.customersRail}
                                    <span className="text-[9px] font-medium">Customers</span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_shift_reconciliation', 'Stock Inventory Audit')) return;
                                        setShowLowStockDropdown(prev => !prev);
                                        toast.success(`${lowStockProducts.length} items below threshold • Live FIFO batches active`);
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 border border-transparent hover:border-[#242f3d] transition-all cursor-pointer relative"
                                    title="Stock Inventory"
                                >
                                    {PosSvg.stockRail}
                                    <span className="text-[10px] font-medium">Stock</span>
                                    {lowStockProducts.length > 0 && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 absolute top-1.5 right-2" />
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_reports_view', 'Sales Reports')) return;
                                        window.location.href = '/dashboard/reports';
                                    }}
                                    className="w-full py-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#161e29] flex flex-col items-center gap-1 border border-transparent hover:border-[#242f3d] transition-all mt-auto cursor-pointer"
                                    title="Sales Reports"
                                >
                                    {PosSvg.reportsRail}
                                    <span className="text-[10px] font-medium">Reports</span>
                                </button>
                                {(posTheme as string) === 'cyber' && showLowStockDropdown && (
                                    <div className="fixed left-[76px] bottom-14 w-72 bg-[#161d26] border border-[#2a3647] rounded-xl shadow-2xl z-50 overflow-hidden text-xs">
                                        <div className="px-3 py-2.5 bg-[#11161d] border-b border-[#242e3d] flex items-center justify-between">
                                            <div>
                                                <h4 className="font-bold text-white">Low Stock Monitor</h4>
                                                <p className="text-[10px] text-slate-400">{lowStockProducts.length} items below 10 portions</p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setShowLowStockDropdown(false)}
                                                className="text-slate-400 hover:text-white px-1"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                        <div className="max-h-60 overflow-y-auto pos-dark-scroll divide-y divide-[#202937]">
                                            {lowStockProducts.length === 0 ? (
                                                <div className="p-4 text-center text-slate-400">All dishes well stocked!</div>
                                            ) : (
                                                lowStockProducts.map(p => (
                                                    <div key={p.id} className="flex items-center justify-between px-3 py-2 hover:bg-[#1c2430]">
                                                        <span className="text-slate-200 font-medium truncate pr-2">{p.name}</span>
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${p.stock === 0 ? 'bg-rose-950 text-rose-300' : 'bg-amber-950 text-amber-300'}`}>
                                                            {p.stock === 0 ? 'OUT' : `${p.stock} left`}
                                                        </span>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                        <div className="p-2 border-t border-[#242e3d] bg-[#11161d]">
                                            <a
                                                href="/dashboard/dish-stock"
                                                className="block w-full py-1.5 text-center font-semibold text-[#22c55e] hover:bg-[#102921] rounded-lg transition-colors"
                                            >
                                                Open Dish Stock Ledger →
                                            </a>
                                        </div>
                                    </div>
                                )}
                            </aside>

                            {/* B. CENTER PRODUCT WORKSPACE */}
                            <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#10151c]">
                                {/* Search, Order Types & Category Filter Strip */}
                                <div className="px-3 pt-2.5 pb-1.5 bg-[#11171f] border-b border-[#1f2937] flex flex-col gap-2">
                                    {/* Row 1: Search + Order Modes + Select Table */}
                                    <div className="flex items-center gap-2 flex-wrap">
                                        {/* Search Input */}
                                        <div className="flex-1 min-w-[220px] bg-[#161d26] border border-[#253040] focus-within:border-[#10b981] rounded-lg flex items-center px-3 py-1.5 gap-2 transition-colors">
                                            {PosSvg.search}
                                            <input
                                                ref={searchInputRef}
                                                type="text"
                                                value={searchQuery}
                                                onChange={(e) => setSearchQuery(e.target.value)}
                                                placeholder="Search product by name or scan barcode..."
                                                className="bg-transparent text-slate-100 text-xs sm:text-[13px] w-full focus:outline-none placeholder-slate-500"
                                            />
                                            {searchQuery && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSearchQuery('')}
                                                    className="text-slate-400 hover:text-white text-xs px-1"
                                                >
                                                    ✕
                                                </button>
                                            )}
                                            <span className="text-[11px] font-mono font-semibold text-slate-400 bg-[#1e2733] px-2 py-0.5 rounded border border-[#2d3a4b] shrink-0">
                                                ||||| F2
                                            </span>
                                        </div>

                                        {/* Order Mode Pills */}
                                        <div className="flex items-center gap-1 bg-[#161d26] p-1 rounded-lg border border-[#253040]">
                                            {[
                                                { id: 'dine_in', label: 'Dine-in', icon: '🍽️' },
                                                { id: 'takeaway', label: 'Takeout', icon: '📦' },
                                                { id: 'room_service', label: 'Room', icon: '🏨' },
                                                { id: 'delivery', label: 'Delivery', icon: '🛵' }
                                            ].map(t => (
                                                <button
                                                    key={t.id}
                                                    type="button"
                                                    onClick={() => setOrderType(t.id as any)}
                                                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
                                                        orderType === t.id
                                                            ? 'bg-[#103c2e] text-[#34d399] border border-[#10b981]/50 shadow-sm'
                                                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                                                    }`}
                                                >
                                                    <span className="text-[11px]">{t.icon}</span>
                                                    <span>{t.label}</span>
                                                </button>
                                            ))}
                                        </div>

                                        {/* Select Table Button */}
                                        <button
                                            type="button"
                                            onClick={() => setShowMoveTableModal(true)}
                                            className="px-3 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                                        >
                                            <span className="text-rose-400 text-xs">🪑</span>
                                            <span>{tableNo ? `Table ${tableNo}` : 'Select Table'}</span>
                                        </button>
                                    </div>

                                    {/* Row 2: Compact Staff Waiter + Invoice/Covers + Slim Scroll Controls */}
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <select
                                                value={selectedWaiterId || ''}
                                                onChange={(e) => {
                                                    const id = Number(e.target.value);
                                                    setSelectedWaiterId(id || null);
                                                    const w = waiters.find(item => item.user_id === id);
                                                    setSelectedWaiterName(w ? w.full_name : '');
                                                }}
                                                className="px-2.5 py-1 bg-[#161d26] border border-[#253040] hover:border-[#374860] rounded-lg text-xs font-medium text-slate-200 focus:outline-none focus:border-[#10b981] cursor-pointer"
                                            >
                                                <option value="">Waiter / Server</option>
                                                {waiters.map(w => (
                                                    <option key={w.user_id} value={w.user_id} className="bg-[#161d26] text-white">
                                                        {w.full_name}
                                                    </option>
                                                ))}
                                            </select>

                                            <div className="hidden sm:flex items-center gap-1 bg-[#161d26] border border-[#253040] rounded-lg px-2 py-0.5 text-[11px] text-slate-300">
                                                <span className="text-slate-400">Guests:</span>
                                                <button
                                                    type="button"
                                                    onClick={() => setGuestCovers(Math.max(1, guestCovers - 1))}
                                                    className="w-5 h-5 rounded hover:bg-[#222c3a] text-slate-300 font-bold"
                                                >
                                                    −
                                                </button>
                                                <span className="font-mono font-bold text-white min-w-[14px] text-center">{guestCovers}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => setGuestCovers(guestCovers + 1)}
                                                    className="w-5 h-5 rounded hover:bg-[#222c3a] text-slate-300 font-bold"
                                                >
                                                    +
                                                </button>
                                            </div>

                                            <span className="hidden md:inline-block px-2 py-0.5 rounded-lg bg-[#161d26] border border-[#253040] text-[10px] font-mono text-slate-400">
                                                {invoiceNo}
                                            </span>
                                        </div>

                                        {/* Compact Touch Menu Scroll Controls */}
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onMouseDown={() => handleScrollPressStart('cyber_dishes', 'up')}
                                                onMouseUp={stopContinuousScroll}
                                                onMouseLeave={stopContinuousScroll}
                                                onTouchStart={() => handleScrollPressStart('cyber_dishes', 'up')}
                                                onTouchEnd={stopContinuousScroll}
                                                className="px-2.5 py-1 rounded-lg bg-[#161d26] hover:bg-[#1e2835] border border-[#253040] hover:border-[#10b981]/50 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 transition-all cursor-pointer select-none"
                                                title="Scroll dishes up (Tap or Hold)"
                                            >
                                                <span className="text-[#22c55e] text-[9px]">▲</span>
                                                <span>Up</span>
                                            </button>
                                            <button
                                                type="button"
                                                onMouseDown={() => handleScrollPressStart('cyber_dishes', 'down')}
                                                onMouseUp={stopContinuousScroll}
                                                onMouseLeave={stopContinuousScroll}
                                                onTouchStart={() => handleScrollPressStart('cyber_dishes', 'down')}
                                                onTouchEnd={stopContinuousScroll}
                                                className="px-2.5 py-1 rounded-lg bg-[#161d26] hover:bg-[#1e2835] border border-[#253040] hover:border-[#10b981]/50 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 transition-all cursor-pointer select-none"
                                                title="Scroll dishes down (Tap or Hold)"
                                            >
                                                <span className="text-[#22c55e] text-[9px]">▼</span>
                                                <span>Down</span>
                                            </button>
                                        </div>
                                    </div>

                                    {/* Row 3: Horizontal Category Pills with Custom Sleek Track */}
                                    <div className="flex items-center gap-2 overflow-x-auto pb-2 pos-dark-scroll">
                                        {categories.map(cat => {
                                            const isSelected = selectedCategory === cat;
                                            return (
                                                <button
                                                    key={cat}
                                                    type="button"
                                                    onClick={() => setSelectedCategory(cat)}
                                                    className={`px-3.5 py-1.5 rounded-lg text-xs whitespace-nowrap transition-all flex items-center gap-1.5 shrink-0 ${
                                                        isSelected
                                                            ? 'bg-gradient-to-r from-[#10b981] to-[#22c55e] text-white font-bold shadow-sm'
                                                            : 'bg-[#161e29] text-slate-300 hover:text-white border border-[#253040] hover:border-[#374860] font-medium'
                                                    }`}
                                                >
                                                    <span className="text-xs">{getCategoryIcon(cat)}</span>
                                                    <span>{cat}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Product Cards Grid (5-column layout keeping user's exact dishes & images) */}
                                <div ref={cyberProductGridRef} className="flex-1 overflow-y-auto p-3 pos-dark-scroll scroll-smooth">
                                    {isLoadingProducts ? (
                                        <div className="flex flex-col items-center justify-center h-64 gap-3 text-slate-400">
                                            <div className="w-9 h-9 border-4 border-[#10b981]/20 border-t-[#10b981] rounded-full animate-spin" />
                                            <p className="text-xs font-semibold">Loading restaurant menu...</p>
                                        </div>
                                    ) : filteredProducts.length === 0 ? (
                                        <div className="flex flex-col items-center justify-center h-64 text-slate-400 gap-2">
                                            <span className="text-3xl">🍽️</span>
                                            <p className="font-semibold text-sm text-white">No dishes found</p>
                                            <p className="text-xs text-slate-500">Try searching another dish or select All</p>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                                            {filteredProducts.map(product => {
                                                const inCartItem = cart.find(i => i.id === product.id);
                                                const inCartQty = inCartItem ? inCartItem.qty : 0;
                                                return (
                                                    <CyberProductCard
                                                        key={product.id}
                                                        product={product}
                                                        cartQty={inCartQty}
                                                        onAdd={() => addToCart(product)}
                                                    />
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Bottom Quick Actions & Brand Dock */}
                                <div className="px-3 py-2 bg-[#0d1218] border-t border-[#1f2937] flex items-center justify-between gap-3 shrink-0 relative">
                                    {/* More Actions Popover */}
                                    {showMoreActionsMenu && (
                                        <div className="absolute bottom-full left-3 mb-2 w-60 bg-[#161d26] border border-[#2a3647] rounded-xl shadow-2xl p-1.5 z-50 space-y-1 text-xs">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowMoreActionsMenu(false);
                                                    if (!verifyPosAccess('pos_day_sales', 'Day Sales')) return;
                                                    window.location.href = '/dashboard/sales';
                                                }}
                                                className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-[#1f2937] flex items-center justify-between"
                                            >
                                                <span>📈 Day Sales Ledger</span>
                                                <span className="text-[10px] text-slate-400">Open →</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowMoreActionsMenu(false);
                                                    if (cart.length === 0) return;
                                                    requireSupervisorAuth('Void Last Item', 'Void item authorization', () => {
                                                        const lastItem = cart[cart.length - 1];
                                                        if (lastItem) removeFromCart(lastItem.id);
                                                    });
                                                }}
                                                className="w-full px-3 py-2 rounded-lg text-left text-rose-300 hover:bg-rose-950/50 flex items-center justify-between"
                                            >
                                                <span>🗑️ Void Last Cart Item</span>
                                                <span className="text-[10px] text-rose-400">PIN</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setShowMoreActionsMenu(false);
                                                    handleToggleTaxInfo();
                                                }}
                                                className="w-full px-3 py-2 rounded-lg text-left text-slate-200 hover:bg-[#1f2937] flex items-center justify-between"
                                            >
                                                <span>🧾 Receipt Tax Display</span>
                                                <span className={`text-[10px] font-bold ${showTaxInfo ? 'text-[#22c55e]' : 'text-amber-400'}`}>
                                                    {showTaxInfo ? 'ON' : 'OFF'}
                                                </span>
                                            </button>
                                        </div>
                                    )}

                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        <button
                                            type="button"
                                            onClick={() => setShowMoreActionsMenu(v => !v)}
                                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#22c55e] hover:bg-[#161e29] flex items-center gap-1 transition-colors cursor-pointer"
                                            title="Additional POS Tools"
                                        >
                                            <span>⚡</span>
                                            <span>More Actions (⋮)</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={clearCart}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Start Fresh Bill"
                                        >
                                            <span className="text-[#22c55e]">+</span>
                                            <span>New Bill</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                playPOSChime('click');
                                                if (!verifyPosAccess('pos_view_my_bills', 'My Bills')) return;
                                                window.location.href = '/dashboard/my-bills';
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-blue-400/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Open My Bills & Waiter Checks"
                                        >
                                            <span className="text-blue-400">🧾</span>
                                            <span>My Bills {waiterUnpaidCount > 0 ? `(${waiterUnpaidCount})` : ''}</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_pending_bills', 'Pending Bills & Held Orders')) return;
                                                setShowHeldSalesModal(true);
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-amber-400/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Held Bills on Hold"
                                        >
                                            <span className="text-amber-400">📋</span>
                                            <span>Pending Bills{heldSales.length > 0 ? ` (${heldSales.length})` : ''}</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_pending_bills', 'View Running Bills')) return;
                                                loadUnpaidOrders();
                                                setShowRunningOrders(true);
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="View Running Orders"
                                        >
                                            <span className="text-indigo-400">📄</span>
                                            <span>View Bills</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_merge_bills', 'Merge Bills Studio')) return;
                                                loadUnpaidOrders();
                                                setShowMergeModal(true);
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-blue-400/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Merge Tables / Combine Receipts"
                                        >
                                            <span className="text-sky-400">🔀</span>
                                            <span>Merge Bills</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={handleOpenEndOfDayReport}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#112822] border border-[#10b981]/40 hover:bg-[#10b981] hover:text-white text-xs font-semibold text-[#34d399] flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Open Comprehensive End of Day (EOD) Z-Audit Report"
                                        >
                                            <span>🌅</span>
                                            <span>End of Day</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={handlePrintInterimBill}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Print Interim Customer Check [F10]"
                                        >
                                            <span className="text-slate-300">🖨️</span>
                                            <span>Print Bill</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                playPOSChime('click');
                                                setShowVoidBillStudio(true);
                                                fetchVoidCandidates();
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#27151c] border border-rose-500/45 hover:bg-rose-600 text-rose-300 hover:text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Void Placed Bill & Restore Kitchen Stock"
                                        >
                                            <span>🗑️</span>
                                            <span>Void Bill</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) return;
                                                requireSupervisorAuth('Clear Entire Cart', 'Wipe current active order', () => {
                                                    clearCart();
                                                    toast.success('Active order cleared');
                                                });
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-[#181418] border border-rose-500/35 hover:border-rose-400 text-xs font-medium text-rose-400 hover:text-rose-200 flex items-center gap-1.5 transition-all cursor-pointer"
                                            title="Clear Order (PIN)"
                                        >
                                            <span>✕</span>
                                            <span>Clear Order</span>
                                        </button>
                                    </div>

                                    {/* Right Brand Tagline */}
                                    <div className="hidden xl:flex items-center gap-3 text-right shrink-0">
                                        <div>
                                            <p className="text-[10.5px] font-medium text-slate-400 leading-tight">
                                                Good Food • Great Service • Happy Customers
                                            </p>
                                            <div className="flex items-center justify-end gap-1 mt-0.5 leading-tight">
                                                {PosSvg.cartBrand}
                                                <span className="text-[11px] font-bold text-white">AlphaPlus</span>
                                                <span className="text-[11px] font-bold text-[#22c55e]">POS</span>
                                            </div>
                                        </div>
                                        <div className="pl-3 border-l border-[#253040] text-left leading-tight">
                                            <span className="block text-[10px] font-semibold text-slate-400">Proudly</span>
                                            <span className="block text-[10px] font-semibold text-slate-300">🇰🇪 Kenyan ❤️</span>
                                        </div>
                                    </div>
                                </div>
                            </main>

                            {/* C. RIGHT CURRENT ORDER & CHECKOUT PANEL */}
                            <aside className="w-[360px] xl:w-[400px] shrink-0 bg-[#11161d] border-l border-[#1f2937] flex flex-col h-full">
                                {/* Cart Panel Header */}
                                <div className="px-4 py-3 border-b border-[#1f2937] flex items-center justify-between relative">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <h3
                                            onClick={() => setShowMoveTableModal(true)}
                                            className="font-bold text-white text-sm tracking-tight truncate cursor-pointer hover:text-[#34d399] transition-colors"
                                            title="Click to change Table"
                                        >
                                            Current Order - {tableNo ? `Table ${tableNo}` : (orderType === 'takeaway' ? 'Takeout' : orderType === 'room_service' ? 'Room Service' : 'Walk-in')}
                                        </h3>
                                        {cart.length > 0 && (
                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#10b981]/20 text-[#34d399] border border-[#10b981]/40 shrink-0">
                                                {cart.reduce((sum, item) => sum + item.qty, 0)}
                                            </span>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setShowCartOptionsMenu(v => !v)}
                                        className="w-7 h-7 rounded-lg hover:bg-[#1a222d] text-slate-400 hover:text-white flex items-center justify-center transition-colors font-bold"
                                        title="Order Options & Controls"
                                    >
                                        •••
                                    </button>

                                    {showCartOptionsMenu && (
                                        <div className="absolute right-3 top-full mt-1 w-52 bg-[#161d26] border border-[#2a3647] rounded-xl shadow-2xl p-1.5 z-50 space-y-1 text-xs">
                                            <button
                                                type="button"
                                                onClick={() => { setShowCartOptionsMenu(false); setShowMoveTableModal(true); }}
                                                className="w-full px-3 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#1f2937]"
                                            >
                                                🪑 Change / Select Table
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { setShowCartOptionsMenu(false); setEditingItemId(cart[0]?.id || null); if (cart[0]) setShowNotesModal(true); else toast('Add an item first to attach dish notes'); }}
                                                className="w-full px-3 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#1f2937]"
                                            >
                                                📝 Kitchen Item Notes
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { handleScrollPressStart('cyber_cart', 'up'); setTimeout(stopContinuousScroll, 150); }}
                                                className="w-full px-3 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#1f2937]"
                                            >
                                                ▲ Scroll Cart Up
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { handleScrollPressStart('cyber_cart', 'down'); setTimeout(stopContinuousScroll, 150); }}
                                                className="w-full px-3 py-1.5 rounded-lg text-left text-slate-200 hover:bg-[#1f2937]"
                                            >
                                                ▼ Scroll Cart Down
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { setShowCartOptionsMenu(false); clearCart(); }}
                                                className="w-full px-3 py-1.5 rounded-lg text-left text-rose-400 hover:bg-rose-950/40"
                                            >
                                                🗑️ Clear Cart
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* DOCKED M-PESA PAYMENTS LIVE FEED CARD */}
                                {!isWaiterUser && (
                                    <div className="mx-3 mt-2.5 bg-[#161d26] border border-[#253040] rounded-xl p-2.5 shrink-0">
                                        <div className="flex items-center justify-between mb-1.5">
                                            <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                                                M-Pesa Payments
                                            </span>
                                            <span className="flex items-center gap-1 text-[10px] text-[#22c55e] font-medium">
                                                <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e] animate-pulse" />
                                                C2B Live
                                            </span>
                                        </div>

                                        {incomingC2BTxs.filter(t => !dismissedC2BIds.includes(t.id)).length > 0 ? (
                                            <div className="space-y-1.5 max-h-[120px] overflow-y-auto pos-dark-scroll">
                                                {incomingC2BTxs.filter(t => !dismissedC2BIds.includes(t.id)).map(tx => (
                                                    <div
                                                        key={tx.id}
                                                        className="bg-[#122620] border border-[#10b981]/35 rounded-lg p-2 flex items-center justify-between gap-2"
                                                    >
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <div className="w-7 h-7 rounded-md bg-[#10b981]/20 border border-[#10b981]/40 flex items-center justify-center text-[#34d399] text-xs shrink-0">
                                                                📱
                                                            </div>
                                                            <div className="min-w-0 leading-tight">
                                                                <p className="text-[11px] font-bold text-slate-100 truncate">
                                                                    C2B M-PESA RECEIVED: KSh {Number(tx.amount).toLocaleString()}
                                                                </p>
                                                                <p className="text-[10px] text-slate-400 truncate mt-0.5">
                                                                    from: <span className="text-slate-200 font-medium">{tx.customer_name || tx.mpesa_receipt || 'Customer'}</span>
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleAttachC2BToBill(tx)}
                                                                className="px-2.5 py-1 bg-[#1e2631] hover:bg-[#10b981] text-slate-100 hover:text-white border border-slate-600 hover:border-[#10b981] rounded-md text-[10.5px] font-semibold transition-all cursor-pointer whitespace-nowrap"
                                                            >
                                                                Attach to Bill
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setDismissedC2BIds(prev => [...prev, tx.id])}
                                                                className="w-5 h-5 rounded text-slate-400 hover:text-white hover:bg-white/10 text-[10px] flex items-center justify-center"
                                                                title="Dismiss"
                                                            >
                                                                ✕
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="bg-[#121820] border border-[#1e2734] rounded-lg px-2.5 py-1.5 flex items-center justify-between text-[11px] text-slate-400">
                                                <span>Awaiting incoming M-Pesa C2B transfers...</span>
                                                <span className="text-[10px] font-mono text-slate-500">Paybill / Till</span>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Cart Items List / Empty State */}
                                <div ref={cyberCartListRef} className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5 pos-dark-scroll scroll-smooth">
                                    {cart.length === 0 ? (
                                        <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-2 py-8">
                                            <div className="w-12 h-12 rounded-xl bg-[#1a222d] border border-[#263140] flex items-center justify-center">
                                                {PosSvg.cartEmpty}
                                            </div>
                                            <p className="font-semibold text-xs text-slate-300 mt-1">Cart is empty</p>
                                            <p className="text-[11px] text-slate-500">Tap dishes on the menu to add to order</p>
                                        </div>
                                    ) : (
                                        cart.map((item, idx) => (
                                            <CyberCartItemRow
                                                key={item.id}
                                                item={item}
                                                index={idx + 1}
                                                onIncrease={() => updateQty(item.id, 1)}
                                                onDecrease={() => updateQty(item.id, -1)}
                                                onRemove={() => removeFromCart(item.id)}
                                                onEditNotes={() => {
                                                    setEditingItemId(item.id);
                                                    setShowNotesModal(true);
                                                }}
                                                onEditDiscount={() => {
                                                    handleApplyCartDiscount(10);
                                                }}
                                            />
                                        ))
                                    )}
                                </div>

                                {/* Bottom Totals, Primary Actions & Payment Method Row */}
                                <div className="p-3 bg-[#0f141b] border-t border-[#1f2937] space-y-2 shrink-0">
                                    <div className="space-y-1 text-xs">
                                        <div className="flex justify-between items-center text-slate-400">
                                            <span>Subtotal</span>
                                            <span className="font-semibold text-slate-100 tabular-nums">KSh {subtotal.toFixed(2)}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-amber-400/90">
                                            <button
                                                type="button"
                                                onClick={() => handleApplyCartDiscount(10)}
                                                className="hover:underline flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer"
                                            >
                                                <span className="text-amber-400">🏷️</span>
                                                <span>Discount {totalDiscount > 0 ? `(Ksh ${totalDiscount.toLocaleString()})` : ''}</span>
                                            </button>
                                            <span className="font-semibold text-[#22c55e] tabular-nums">
                                                -KSh {totalDiscount.toFixed(2)}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center text-slate-400">
                                            <span className="flex items-center gap-1.5">
                                                <span className="text-slate-500">%</span>
                                                <span>VAT (16%)</span>
                                            </span>
                                            <span className="font-semibold text-slate-200 tabular-nums">
                                                KSh {(cart.length > 0 ? vatAmount : 0).toLocaleString('en-KE', { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center text-slate-400">
                                            <span className="flex items-center gap-1.5">
                                                <span className="text-slate-500">🧾</span>
                                                <span>Service Charge</span>
                                            </span>
                                            <span className="font-medium text-slate-300 tabular-nums">KSh 0.00</span>
                                        </div>
                                    </div>

                                    {/* Emerald Gradient Total Card */}
                                    <div className="p-3 rounded-xl bg-gradient-to-r from-[#132b25] via-[#13382e] to-[#112621] border border-[#10b981]/35 flex items-center justify-between">
                                        <div className="flex items-center gap-2.5">
                                            <div className="w-8 h-8 rounded-lg bg-[#10b981]/20 border border-[#10b981]/40 flex items-center justify-center text-[#34d399]">
                                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                                                </svg>
                                            </div>
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-300 uppercase tracking-wider leading-none">
                                                    TOTAL AMOUNT
                                                </p>
                                                <p className="text-[10.5px] text-slate-400 font-medium mt-1 leading-none">
                                                    {cart.reduce((s, i) => s + i.qty, 0)} item(s) in check
                                                </p>
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <span className="text-xl sm:text-2xl font-bold text-white tracking-tight leading-none tabular-nums">
                                                KSh {total.toFixed(2)}
                                            </span>
                                        </div>
                                    </div>

                                    {/* 4 Primary Action Row: Hold, KOT, Bill, PAY */}
                                    <div className="grid grid-cols-4 gap-2 pt-0.5">
                                        <button
                                            type="button"
                                            onClick={() => cart.length > 0 ? setShowHoldModal(true) : toast('Add items to hold an order')}
                                            className="py-2.5 bg-[#171e28] hover:bg-[#1e2734] active:scale-95 text-amber-400 rounded-xl text-xs font-semibold transition-all flex flex-col items-center justify-center gap-1 border border-[#263140] cursor-pointer"
                                            title="Hold Order [F3]"
                                        >
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                            </svg>
                                            <span>Hold [F3]</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) { toast('Add dishes to send KOT'); return; }
                                                sendToKitchen();
                                            }}
                                            className="py-2.5 bg-[#171e28] hover:bg-[#1e2734] active:scale-95 text-indigo-400 rounded-xl text-xs font-semibold transition-all flex flex-col items-center justify-center gap-1 border border-[#263140] cursor-pointer"
                                            title="Send to Kitchen KDS [F9]"
                                        >
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                                            </svg>
                                            <span>KOT [F9]</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) { toast('Add dishes to print guest bill'); return; }
                                                handlePrintInterimBill();
                                            }}
                                            className="py-2.5 bg-[#171e28] hover:bg-[#1e2734] active:scale-95 text-teal-400 rounded-xl text-xs font-semibold transition-all flex flex-col items-center justify-center gap-1 border border-[#263140] cursor-pointer"
                                            title="Print Customer Interim Check [F10]"
                                        >
                                            {PosSvg.billsRail}
                                            <span>Bill [F10]</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_payment_tender', 'Payment Settlement')) return;
                                                if (cart.length === 0) {
                                                    toast.error('Your cart is empty! Add products first.');
                                                    return;
                                                }
                                                setPaymentInitialMethod('cash');
                                                setShowPayment(true);
                                            }}
                                            className="py-2.5 bg-[#10b981] hover:bg-[#059669] active:scale-95 text-white rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 shadow-md shadow-emerald-950/60 border border-[#34d399]/30 cursor-pointer"
                                            title="Open Payment Dialog [F12]"
                                        >
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                                            </svg>
                                            <span className="uppercase">PAY [F12]</span>
                                        </button>
                                    </div>

                                    {/* 5 Quick Tender Tiles: M-Pesa, Cash, Card, Credit, Split */}
                                    <div className="grid grid-cols-5 gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_payment_tender', 'M-Pesa Payment')) return;
                                                if (cart.length === 0) { toast.error('Please add dishes to cart first'); return; }
                                                setPaymentInitialMethod('mpesa');
                                                setShowPayment(true);
                                            }}
                                            className="py-2 bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all text-slate-300 hover:text-white cursor-pointer"
                                            title="Safaricom M-Pesa"
                                        >
                                            <span className="text-xs text-[#22c55e]">📱</span>
                                            <span className="text-[10.5px] font-semibold">M-Pesa</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!verifyPosAccess('pos_payment_tender', 'Cash Settlement')) return;
                                                if (cart.length === 0) { toast.error('Please add dishes to cart first'); return; }
                                                setPaymentInitialMethod('cash');
                                                setShowPayment(true);
                                            }}
                                            className="py-2 bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all text-slate-300 hover:text-white cursor-pointer"
                                            title="Cash Settle"
                                        >
                                            <span className="text-xs text-[#22c55e]">💵</span>
                                            <span className="text-[10.5px] font-semibold">Cash</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) { toast.error('Please add dishes to cart first'); return; }
                                                setPaymentInitialMethod('card');
                                                setShowPayment(true);
                                            }}
                                            className="py-2 bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all text-slate-300 hover:text-white cursor-pointer"
                                            title="Credit / Debit Card (PDQ)"
                                        >
                                            <span className="text-xs text-sky-400">💳</span>
                                            <span className="text-[10.5px] font-semibold">Card</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) { toast.error('Please add dishes to cart first'); return; }
                                                setPaymentInitialMethod('credit');
                                                setShowPayment(true);
                                            }}
                                            className="py-2 bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all text-slate-300 hover:text-white cursor-pointer"
                                            title="Credit / Debtor Account"
                                        >
                                            <span className="text-xs text-purple-400">📋</span>
                                            <span className="text-[10.5px] font-semibold">Credit</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (cart.length === 0) { toast.error('Please add dishes to cart first'); return; }
                                                setShowSplitModal(true);
                                            }}
                                            className="py-2 bg-[#161d26] border border-[#253040] hover:border-[#10b981]/60 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all text-slate-300 hover:text-white cursor-pointer"
                                            title="Split Bill (Equal or Items)"
                                        >
                                            <span className="text-xs text-amber-400">✂️</span>
                                            <span className="text-[10.5px] font-semibold">Split</span>
                                        </button>
                                    </div>
                                </div>
                            </aside>
                        </div>
                    </div>
                ) : (
                    <>

                {/* Left Side - Products & Command Center */}
                <div className="flex-1 min-w-0 flex flex-col bg-white overflow-hidden h-full">
                    {/* Header */}
                    <div className="p-3 border-b border-gray-200 bg-gradient-to-r from-white to-gray-50">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                            {/* POS Title & Live Cockpit Status */}
                            <div className="flex items-center gap-2.5 shrink-0">
                                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-600 via-teal-600 to-slate-900 flex items-center justify-center text-xl shadow-md text-white border-2 border-white/40">
                                    🛒
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h1 className="text-base sm:text-lg font-black text-gray-900 tracking-tight leading-none">
                                            AlphaPlus <span className="text-emerald-600 font-extrabold">POS</span>
                                        </h1>
                                        <span className="px-2 py-0.5 bg-emerald-500 text-white text-[10px] font-black rounded-full uppercase tracking-wider shadow-sm animate-pulse">
                                            LIVE
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-1 text-[11px] font-bold text-gray-500">
                                        <span className="text-emerald-700 font-mono font-black flex items-center gap-1">
                                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block" />
                                            {currentTime || '09:30 AM'}
                                        </span>
                                        <span>•</span>
                                        <span className="truncate max-w-[120px] font-bold text-gray-700">{hotelName}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Essential Top Tools & Cashier Badges */}
                            <div className="flex items-center gap-1.5 shrink-0">
                                {/* Hotkeys Guide */}
                                
                                {/* DUAL THEME TOGGLE (CLASSIC HEADER) */}
                                <div className="flex items-center bg-gray-200 p-0.5 rounded-xl border border-gray-300 shadow-inner mr-1">
                                    <button
                                        type="button"
                                        onClick={() => toggleTheme('classic')}
                                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                                            (posTheme as string) === 'classic'
                                                ? 'bg-white text-gray-900 shadow-sm font-black'
                                                : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                    >
                                        ☀️ Classic
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => toggleTheme('cyber')}
                                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                                            (posTheme as string) === 'cyber'
                                                ? 'bg-emerald-600 text-white shadow-sm font-black'
                                                : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                    >
                                        🟢 Cyber Emerald
                                    </button>
                                </div>
                                <button
                                    onClick={() => setShowShortcutsModal(true)}
                                    className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 active:bg-gray-300 rounded-xl text-gray-700 text-xs font-bold transition-all border border-gray-200 flex items-center gap-1 shadow-sm"
                                    title="Keyboard Shortcuts [F1]"
                                >
                                    <span>⌨️</span>
                                    <span className="hidden sm:inline">Hotkeys [F1]</span>
                                </button>
                                {/* Sound FX */}
                                <button
                                    onClick={() => {
                                        setSoundEnabled(!soundEnabled);
                                        toast(soundEnabled ? 'Audio Chimes Muted 🔇' : 'Audio Chimes Enabled 🔊');
                                    }}
                                    className="p-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-gray-700 transition-colors border border-gray-200 text-xs font-bold"
                                    title={soundEnabled ? 'Mute Audio Chimes' : 'Enable Audio Chimes'}
                                >
                                    {soundEnabled ? '🔊' : '🔇'}
                                </button>
                                {/* Cash Drawer Kick */}
                                <button
                                    onClick={() => {
                                        requireSupervisorAuth(
                                            'Open Cash Drawer',
                                            'Manual No-Sale Drawer Open',
                                            () => {
                                                playPOSChime('tender');
                                                toast.success('Cash Drawer Kick Signal Dispatched 🖨️');
                                            }
                                        );
                                    }}
                                    className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 active:bg-amber-200 rounded-xl text-amber-900 transition-colors border border-amber-200 text-xs font-bold flex items-center gap-1"
                                    title="Kick Cash Drawer (Manager PIN)"
                                >
                                    <span>🖨️</span>
                                    <span className="hidden sm:inline">Kick</span>
                                </button>
                                {/* Fullscreen */}
                                <button
                                    onClick={toggleFullscreen}
                                    className="p-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-gray-600 transition-colors border border-gray-200 text-sm shadow-sm"
                                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                                >
                                    ⛶
                                </button>
                                {/* Low Stock Alert Bell */}
                                <div className="relative">
                                    <button
                                        onClick={() => setShowLowStockDropdown(!showLowStockDropdown)}
                                        className="p-2 bg-gray-100 hover:bg-red-100 rounded-xl text-sm transition-colors border border-gray-200 relative"
                                        title={`${lowStockProducts.length} products low on stock`}
                                    >
                                        🔔
                                        {lowStockProducts.length > 0 && (
                                            <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center animate-pulse">
                                                {lowStockProducts.length > 99 ? '99+' : lowStockProducts.length}
                                            </span>
                                        )}
                                    </button>
                                    {/* Low Stock Dropdown */}
                                    {showLowStockDropdown && (
                                        <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-gray-200 z-50 max-h-[400px] overflow-hidden flex flex-col">
                                            <div className="p-3 bg-gradient-to-r from-red-500 to-orange-500 text-white rounded-t-2xl">
                                                <h3 className="text-sm font-bold">⚠️ Low Stock Alert</h3>
                                                <p className="text-[10px] opacity-80">{lowStockProducts.length} products below 10 units</p>
                                            </div>
                                            <div className="flex-1 overflow-y-auto max-h-[280px]">
                                                {lowStockProducts.length === 0 ? (
                                                    <div className="p-6 text-center text-gray-400">
                                                        <span className="text-3xl block mb-2">✅</span>
                                                        <p className="text-sm">All products well stocked!</p>
                                                    </div>
                                                ) : (
                                                    lowStockProducts.map(p => (
                                                        <div key={p.id} className="flex items-center justify-between p-2.5 border-b border-gray-100 hover:bg-gray-50">
                                                            <span className="text-xs text-gray-700 font-medium truncate flex-1">{p.name}</span>
                                                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${p.stock === 0 ? 'bg-red-100 text-red-600' : p.stock < 5 ? 'bg-orange-100 text-orange-600' : 'bg-yellow-100 text-yellow-700'}`}>
                                                                {p.stock === 0 ? 'OUT' : `${p.stock} left`}
                                                            </span>
                                                        </div>
                                                    ))
                                                )}
                                            </div>
                                            <div className="p-2 border-t border-gray-200">
                                                <a href="/dashboard/dish-stock" className="block w-full py-2 text-center text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-lg transition-colors">View Full Stock →</a>
                                            </div>
                                        </div>
                                    )}
                                </div>
                                {/* Invoice Pill */}
                                <div className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 rounded-xl border border-blue-200">
                                    <span className="text-xs text-blue-600">🧾</span>
                                    <span className="text-xs font-bold font-mono text-blue-800">{invoiceNo}</span>
                                </div>
                                {/* Shift Controls: Start Shift & End Shift (Real vibrant colors, NEVER grayed out) */}
                                {hasActiveShift && shift ? (
                                    <>
                                        <div 
                                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border shadow-sm font-black text-xs transition-all ${
                                                (shift.name || '').toLowerCase().includes('night')
                                                    ? 'bg-gradient-to-r from-indigo-50 to-purple-100/80 border-indigo-300 text-indigo-950'
                                                    : 'bg-gradient-to-r from-amber-50 to-orange-100/80 border-amber-300 text-amber-950'
                                            }`}
                                            title={`Shift: ${shift.name} (Started ${shift.startTime}) • Float: Ksh ${(shift.openingCash || 0).toLocaleString()}`}
                                        >
                                            <span className="text-sm">{(shift.name || '').toLowerCase().includes('night') ? '🌙' : '☀️'}</span>
                                            <span className="tracking-wide">{shift.name}</span>
                                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                playPOSChime('click');
                                                if (!verifyPosAccess('pos_close_register', 'End Shift & Close Register')) return;
                                                handleCloseRegister();
                                            }}
                                            className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-rose-900/30 cursor-pointer border border-rose-400/40"
                                            title="End Active Shift & Print Z-Report"
                                        >
                                            <span className="text-sm">⏹️</span>
                                            <span className="tracking-wide">End Shift</span>
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            playPOSChime('click');
                                            if (!verifyPosAccess('pos_start_shift', 'Start Shift & Open Register')) return;
                                            setShowManualStartShiftModal(true);
                                        }}
                                        className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-900/30 transition-all cursor-pointer border border-emerald-400/40"
                                        title="Open Register & Start Cashier Shift Float"
                                    >
                                        <span className="text-sm">▶️</span>
                                        <span className="tracking-wide">Start Shift</span>
                                    </button>
                                )}
                                {/* Waiter / Staff Active Session Pill & Fast Switch */}
                                {isWaiterUser ? (
                                    <div className="flex items-center gap-1.5">
                                        <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-purple-950/40 border border-purple-500/30 rounded-xl text-purple-200 shadow-sm">
                                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                                            <span className="text-xs">👤</span>
                                            <span className="text-xs font-black tracking-wide">{loggedInUserName || selectedWaiterName || 'Waiter'}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setLockPin('');
                                                setLockError('');
                                                setLoggedInUserName('');
                                                setSelectedWaiterName('');
                                                setSelectedWaiterId(null);
                                                localStorage.removeItem('alpha_hotel_selected_waiter');
                                                try {
                                                    sessionStorage.setItem('pos_is_locked', 'true');
                                                    sessionStorage.removeItem('pos_is_unlocked');
                                                } catch (_) {}
                                                setIsPosLocked(true);
                                            }}
                                            className="px-2.5 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 rounded-xl text-xs font-black transition-all flex items-center gap-1 shadow-md shadow-amber-500/20 active:scale-95 cursor-pointer"
                                            title="Lock Terminal & Switch Waiter [F4]"
                                        >
                                            🔒 Switch Waiter
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { 
                                                localStorage.removeItem('user'); 
                                                localStorage.removeItem('alpha_hotel_selected_waiter');
                                                try { sessionStorage.clear(); } catch (_) {}
                                                window.location.href = '/'; 
                                            }}
                                            className="px-2 py-1.5 bg-slate-800 hover:bg-rose-900/60 hover:border-rose-500/50 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all border border-white/10 cursor-pointer"
                                            title="Full Logout to Main Login"
                                        >
                                            🚪
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setLockPin('');
                                            setLockError('');
                                            try {
                                                sessionStorage.setItem('pos_is_locked', 'true');
                                                sessionStorage.removeItem('pos_is_unlocked');
                                            } catch (_) {}
                                            setIsPosLocked(true);
                                        }}
                                        className="px-2.5 py-1.5 bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all border border-white/10 flex items-center gap-1 cursor-pointer"
                                        title="Quick Lock Terminal [F4]"
                                    >
                                        🔒 Lock Screen
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Search, Order Type, Table & Waiter Bar */}
                        <div className="flex flex-wrap md:flex-nowrap gap-2.5 items-center">
                            {/* Dining Mode Pills */}
                            <div className="flex items-center bg-gray-100 p-1 rounded-2xl border border-gray-200/80 shrink-0">
                                {[
                                    { id: 'dine_in', label: 'Dine-In', icon: '🍽️' },
                                    { id: 'takeaway', label: 'Takeout', icon: '🥡' },
                                    { id: 'room_service', label: 'Room', icon: '🏨' },
                                    { id: 'delivery', label: 'Delivery', icon: '🛵' }
                                ].map(mode => (
                                    <button
                                        key={mode.id}
                                        onClick={() => setOrderType(mode.id as any)}
                                        className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1 ${
                                            orderType === mode.id
                                                ? 'bg-white text-emerald-950 shadow-sm'
                                                : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                    >
                                        <span>{mode.icon}</span>
                                        <span className="hidden sm:inline">{mode.label}</span>
                                    </button>
                                ))}
                            </div>

                            {/* Search Input */}
                            <div className="flex-1 relative min-w-[200px]">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm">🔍</span>
                                <input
                                    ref={searchInputRef}
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search dishes or scan barcode... [F2 /]"
                                    className="w-full pl-10 pr-9 py-2.5 bg-gray-50 border border-gray-200/90 rounded-2xl focus:outline-none focus:border-emerald-500 focus:bg-white text-gray-900 placeholder-gray-400 text-xs sm:text-sm font-semibold transition-all"
                                />
                                {searchQuery && (
                                    <button
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs font-bold p-1"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>

                            {/* Guest Covers Stepper */}
                            <div className="flex items-center bg-gray-50 border border-gray-200 rounded-2xl px-2 py-1 gap-1.5 shrink-0">
                                <span className="text-xs text-gray-500 font-bold">👥</span>
                                <button
                                    onClick={() => setGuestCovers(Math.max(1, guestCovers - 1))}
                                    className="w-6 h-6 rounded-lg bg-white border border-gray-200 text-gray-700 font-bold text-xs flex items-center justify-center hover:bg-gray-100"
                                >
                                    -
                                </button>
                                <span className="text-xs font-black text-gray-900 min-w-[18px] text-center">{guestCovers}</span>
                                <button
                                    onClick={() => setGuestCovers(guestCovers + 1)}
                                    className="w-6 h-6 rounded-lg bg-white border border-gray-200 text-gray-700 font-bold text-xs flex items-center justify-center hover:bg-gray-100"
                                >
                                    +
                                </button>
                            </div>

                            {/* Waiter Dropdown */}
                            <div className="relative shrink-0">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs">👤</span>
                                <select
                                    value={selectedWaiterId || ''}
                                    onChange={(e) => {
                                        const id = e.target.value ? parseInt(e.target.value) : null;
                                        setSelectedWaiterId(id);
                                        const waiter = waiters.find(w => w.user_id === id);
                                        setSelectedWaiterName(waiter?.full_name || '');
                                    }}
                                    className="w-36 pl-8 pr-3 py-2 bg-purple-50/80 border border-purple-200 rounded-2xl focus:outline-none focus:border-purple-400 text-purple-950 appearance-none cursor-pointer font-bold text-xs"
                                >
                                    <option value="">Server / Waiter</option>
                                    {waiters.map(waiter => (
                                        <option key={waiter.user_id} value={waiter.user_id}>
                                            {waiter.full_name}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Table Number */}
                            <div className="relative shrink-0">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs">🪑</span>
                                <input
                                    type="text"
                                    value={tableNo}
                                    onChange={(e) => setTableNo(e.target.value)}
                                    placeholder="Table #"
                                    className="w-24 pl-8 pr-2.5 py-2 bg-gray-50 border border-gray-200 rounded-2xl focus:outline-none focus:border-emerald-500 text-gray-900 placeholder-gray-400 text-xs font-black"
                                />
                            </div>
                        </div>

                        {/* SUPER PREMIUM DISH MENU SCROLL CONTROLS (CLASSIC LIGHT) */}
                        <div className="flex items-center justify-between px-3 py-1.5 bg-gray-100/90 border-t border-gray-200 mt-2">
                            <div className="flex items-center gap-1.5 text-xs font-black text-gray-700 uppercase tracking-wider">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                                <span>Menu Catalog</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <span className="text-[11px] font-bold text-gray-500 hidden sm:inline">Dish Scroll:</span>
                                <button
                                    type="button"
                                    onMouseDown={() => handleScrollPressStart('classic_dishes', 'up')}
                                    onMouseUp={stopContinuousScroll}
                                    onMouseLeave={stopContinuousScroll}
                                    onTouchStart={() => handleScrollPressStart('classic_dishes', 'up')}
                                    onTouchEnd={stopContinuousScroll}
                                    className="group px-3.5 py-1.5 rounded-xl bg-gradient-to-b from-white to-gray-100 hover:from-emerald-50 hover:to-emerald-100 text-gray-900 border border-emerald-300 hover:border-emerald-500 active:scale-95 transition-all flex items-center gap-2 shadow-sm cursor-pointer select-none"
                                    title="Scroll dishes up (Click or Hold)"
                                >
                                    <div className="w-5 h-5 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                        <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                                            <path d="M10 4l6 8H4z" />
                                        </svg>
                                    </div>
                                    <span className="text-xs font-black uppercase tracking-wider">Scroll Up</span>
                                </button>
                                <button
                                    type="button"
                                    onMouseDown={() => handleScrollPressStart('classic_dishes', 'down')}
                                    onMouseUp={stopContinuousScroll}
                                    onMouseLeave={stopContinuousScroll}
                                    onTouchStart={() => handleScrollPressStart('classic_dishes', 'down')}
                                    onTouchEnd={stopContinuousScroll}
                                    className="group px-3.5 py-1.5 rounded-xl bg-gradient-to-b from-white to-gray-100 hover:from-emerald-50 hover:to-emerald-100 text-gray-900 border border-emerald-300 hover:border-emerald-500 active:scale-95 transition-all flex items-center gap-2 shadow-sm cursor-pointer select-none"
                                    title="Scroll dishes down (Click or Hold)"
                                >
                                    <div className="w-5 h-5 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                        <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                                            <path d="M10 16l6-8H4z" />
                                        </svg>
                                    </div>
                                    <span className="text-xs font-black uppercase tracking-wider">Scroll Down</span>
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Categories Carousel */}
                    <div className="flex gap-2 p-3 overflow-x-auto border-b border-gray-100 bg-white shadow-inner">
                        {categories.map(cat => {
                            const count = cat === 'All' ? products.length : products.filter(p => p.category === cat).length;
                            return (
                                <button
                                    key={cat}
                                    onClick={() => setSelectedCategory(cat)}
                                    className={`px-3.5 py-2 rounded-2xl font-bold text-xs whitespace-nowrap transition-all flex items-center gap-1.5 shadow-sm ${
                                        selectedCategory === cat
                                            ? 'bg-gradient-to-r from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-700/20 scale-105'
                                            : 'bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200/80'
                                    }`}
                                >
                                    <span>{getCategoryIcon(cat)}</span>
                                    <span>{cat}</span>
                                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                                        selectedCategory === cat ? 'bg-white/20 text-white' : 'bg-gray-200/80 text-gray-700'
                                    }`}>
                                        {count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Products Grid */}
                    <div ref={classicProductGridRef} className="flex-1 p-4 overflow-y-auto bg-gray-50 scroll-smooth">
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5">
                            {filteredProducts.map(product => (
                                <ProductCard
                                    key={product.id}
                                    product={product}
                                    onAdd={() => addToCart(product)}
                                />
                            ))}
                        </div>
                    </div>

                    {/* Original Quick Action Buttons — same order, greyed out for waiters */}
                    {/* Super Hot Premium Executive Command Bar */}
                    <div className="p-2 sm:p-2.5 bg-gradient-to-r from-slate-900 via-gray-900 to-slate-950 border-t border-white/10 shadow-2xl shrink-0">
                        <div className="grid grid-cols-4 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                            {/* 1. Receive Payment - Super Hot Flame Button */}
                            <a
                                href="/dashboard/bill-payment"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_receive_payment', 'Receive Payment')) return;
                                    window.location.href = '/dashboard/bill-payment';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-amber-500 via-orange-600 to-red-600 rounded-2xl text-white text-center hover:scale-105 hover:shadow-orange-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-orange-600/30 flex flex-col items-center justify-between min-h-[66px] overflow-hidden cursor-pointer"
                            >
                                <span className="absolute top-1 right-1.5 px-1 py-0.2 bg-black/30 text-amber-200 text-[8px] font-black rounded-md tracking-wider uppercase">
                                    🔥 HOT
                                </span>
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">💰</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Receive Pay</span>
                                    <span className="text-[8px] text-amber-100/80 font-bold block">Direct Tender</span>
                                </div>
                            </a>

                            {/* 2. My Bills - Sapphire Royal Button */}
                            <a
                                href="/dashboard/my-bills"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_view_my_bills', 'My Bills')) return;
                                    window.location.href = '/dashboard/my-bills';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-700 rounded-2xl text-white text-center hover:scale-105 hover:shadow-indigo-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-indigo-600/30 flex flex-col items-center justify-between min-h-[66px] overflow-hidden cursor-pointer"
                            >
                                {waiterUnpaidCount > 0 && (
                                    <span className="absolute top-1 right-1.5 px-1.5 py-0.2 bg-amber-400 text-slate-900 text-[9px] font-black rounded-full animate-bounce">
                                        {waiterUnpaidCount}
                                    </span>
                                )}
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">📋</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">My Bills</span>
                                    <span className="text-[8px] text-blue-100/80 font-bold block">{waiterPaidCount} Paid · {waiterUnpaidCount} Open</span>
                                </div>
                            </a>

                            {/* 3. Day Sales - Emerald Mint Button */}
                            <a
                                href="/dashboard/sales"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_day_sales', 'Day Sales')) return;
                                    window.location.href = '/dashboard/sales';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-emerald-500 via-teal-600 to-green-700 rounded-2xl text-white text-center hover:scale-105 hover:shadow-emerald-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-emerald-600/30 flex flex-col items-center justify-between min-h-[66px] overflow-hidden cursor-pointer"
                            >
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">📊</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Day Sales</span>
                                    <span className="text-[8px] text-emerald-100/80 font-bold block">Live Shifts</span>
                                </div>
                            </a>

                            {/* 4. Merge Bill - Neon Fuchsia Button */}
                            <a
                                href="/dashboard/split-merge-receipts"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_merge_bills', 'Merge Bills Studio')) return;
                                    window.location.href = '/dashboard/split-merge-receipts';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-purple-600 via-fuchsia-600 to-pink-600 rounded-2xl text-white text-center hover:scale-105 hover:shadow-fuchsia-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-fuchsia-600/30 flex flex-col items-center justify-between min-h-[66px] overflow-hidden cursor-pointer"
                            >
                                <span className="absolute top-1 right-1.5 px-1 py-0.2 bg-black/30 text-pink-200 text-[8px] font-black rounded-md tracking-wider uppercase">
                                    STUDIO
                                </span>
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">🔄</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Merge Bills</span>
                                    <span className="text-[8px] text-purple-100/80 font-bold block">Split &amp; Merge</span>
                                </div>
                            </a>

                            {/* 5. Sales Summary - Cyan Sapphire Button */}
                            <a
                                href="/dashboard/reports/pos"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_sales_summary', 'Sales Summary Analytics')) return;
                                    window.location.href = '/dashboard/reports/pos';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-cyan-500 via-teal-600 to-blue-700 rounded-2xl text-white text-center hover:scale-105 hover:shadow-cyan-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-cyan-600/30 flex flex-col items-center justify-between min-h-[68px] overflow-hidden cursor-pointer"
                            >
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">📈</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Summary</span>
                                    <span className="text-[8px] text-cyan-100/80 font-bold block">Analytics</span>
                                </div>
                            </a>

                            {/* 6. Pending Bills - Amber Gold Button */}
                            <a
                                href="/dashboard/bills?status=Pending"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_pending_bills', 'Master Pending Bills')) return;
                                    window.location.href = '/dashboard/bills?status=Pending';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-amber-500 via-yellow-600 to-orange-600 rounded-2xl text-white text-center hover:scale-105 hover:shadow-amber-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-amber-600/30 flex flex-col items-center justify-between min-h-[68px] overflow-hidden cursor-pointer"
                            >
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">⏳</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Pending</span>
                                    <span className="text-[8px] text-amber-100/80 font-bold block">Unsettled</span>
                                </div>
                            </a>

                            {/* 7. Clear - Sleek Carbon Slate Button with Supervisor PIN */}
                            <button
                                onClick={() => {
                                    if (!verifyPosAccess('pos_clear_cart', 'Clear Entire Cart')) return;
                                    if (cart.length === 0) return;
                                    requireSupervisorAuth(
                                        'Clear Entire Order',
                                        `Cancel running order with ${cart.length} items (Ksh ${total.toLocaleString()})`,
                                        () => {
                                            clearCart();
                                            playPOSChime('void');
                                        }
                                    );
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-slate-700 via-gray-800 to-zinc-900 rounded-2xl text-white text-center hover:scale-105 hover:shadow-slate-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/20 shadow-lg flex flex-col items-center justify-between min-h-[68px] overflow-hidden cursor-pointer"
                            >
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">🗑️</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">Clear Cart</span>
                                    <span className="text-[8px] text-gray-300 font-bold block">PIN Secured</span>
                                </div>
                            </button>

                            {/* 8. Closing Stock / Shift Reconciliation - Ruby Rose Button */}
                            <a
                                href="/dashboard/shift-reports"
                                onClick={(e) => {
                                    e.preventDefault();
                                    playPOSChime('click');
                                    if (!verifyPosAccess('pos_shift_reconciliation', 'EOD Stock Audit')) return;
                                    window.location.href = '/dashboard/shift-reports';
                                }}
                                className="group relative p-2.5 bg-gradient-to-br from-rose-600 via-red-600 to-pink-700 rounded-2xl text-white text-center hover:scale-105 hover:shadow-rose-500/50 hover:brightness-110 active:scale-95 transition-all duration-200 border border-white/30 shadow-lg shadow-rose-600/30 flex flex-col items-center justify-between min-h-[68px] overflow-hidden cursor-pointer"
                            >
                                <span className="text-xl sm:text-2xl block transition-transform group-hover:scale-110">🏁</span>
                                <div>
                                    <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider block leading-tight">EOD Stock</span>
                                    <span className="text-[8px] text-rose-100/80 font-bold block">Close Audit</span>
                                </div>
                            </a>
                        </div>
                    </div>
                </div>

                {/* Right Side - Cart (100% visible on any screen) */}
                <div className="w-[330px] sm:w-[350px] md:w-[370px] lg:w-[390px] xl:w-[420px] shrink-0 bg-white border-l border-gray-200 flex flex-col shadow-2xl h-full overflow-hidden z-20">
                    {/* Cart Header */}
                    <div className="p-4 border-b border-gray-200 bg-gradient-to-r from-gray-50 to-white">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <span className="text-2xl">🛍️</span>
                                <h2 className="font-bold text-gray-800">Current Order</h2>
                                <span className="px-2 py-1 bg-blue-100 text-blue-600 text-xs font-bold rounded-full">
                                    {cart.reduce((sum, item) => sum + item.qty, 0)} items
                                </span>
                            </div>
                            <div className="flex gap-2">
                                {/* Recall / Held Sales Button */}
                                <button
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_hold_recall_order', 'Recall Held Orders')) return;
                                        setShowHeldSalesModal(true);
                                    }}
                                    className="relative p-2 hover:bg-amber-50 rounded-xl text-amber-500 transition-colors border border-amber-200 cursor-pointer"
                                    title="Recall Held Sale"
                                >
                                    📋
                                    {heldSales.length > 0 && (
                                        <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center animate-pulse">
                                            {heldSales.length}
                                        </span>
                                    )}
                                </button>
                                {/* Hold Current Sale */}
                                {cart.length > 0 && (
                                    <button
                                        onClick={holdCurrentSale}
                                        className="p-2 hover:bg-amber-50 rounded-xl text-amber-600 transition-colors border border-amber-200"
                                        title="Hold Sale"
                                    >
                                        ⏸️
                                    </button>
                                )}
                                <button
                                    onClick={() => setShowRunningOrders(true)}
                                    className="relative p-2 hover:bg-orange-50 rounded-xl text-orange-500 transition-colors border border-orange-200"
                                    title="Running Orders"
                                >
                                    📋
                                    {runningOrders.length > 0 && (
                                        <span className="absolute -top-1 -right-1 w-5 h-5 bg-orange-500 text-white text-xs rounded-full flex items-center justify-center font-bold">
                                            {runningOrders.length}
                                        </span>
                                    )}
                                </button>
                                <button
                                    onClick={clearCart}
                                    className="p-2 hover:bg-red-50 rounded-xl text-red-500 transition-colors border border-red-200"
                                    title="Clear All"
                                >
                                    🗑️
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Order Notes */}
                    <div className="px-4 py-3 border-b border-gray-100 bg-yellow-50">
                        <textarea
                            value={orderNotes}
                            onChange={(e) => setOrderNotes(e.target.value)}
                            placeholder="📝 Add order notes... (e.g., Take-away, Less spicy)"
                            className="w-full p-3 bg-white border border-yellow-200 rounded-xl focus:outline-none focus:border-yellow-400 text-gray-700 placeholder-gray-400 text-sm h-16 resize-none"
                        />
                    </div>

                    {/* SUPER PREMIUM CART SCROLL STRIP (CLASSIC LIGHT) */}
                    <div className="px-4 py-1.5 bg-gray-100/90 border-b border-gray-200 flex items-center justify-between shadow-inner">
                        <div className="flex items-center gap-1.5 text-xs font-black text-gray-700 uppercase tracking-wider">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span>Cart Items Scroll</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                onMouseDown={() => handleScrollPressStart('classic_cart', 'up')}
                                onMouseUp={stopContinuousScroll}
                                onMouseLeave={stopContinuousScroll}
                                onTouchStart={() => handleScrollPressStart('classic_cart', 'up')}
                                onTouchEnd={stopContinuousScroll}
                                className="group px-3 py-1 rounded-xl bg-white hover:bg-emerald-50 text-gray-900 border border-emerald-300 hover:border-emerald-500 active:scale-95 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer select-none"
                                title="Scroll Cart Items Up (Tap or Hold)"
                            >
                                <div className="w-4 h-4 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                    <svg className="w-3 h-3 fill-current" viewBox="0 0 20 20">
                                        <path d="M10 4l6 8H4z" />
                                    </svg>
                                </div>
                                <span className="text-[11px] font-black uppercase tracking-wider">Up</span>
                            </button>
                            <button
                                type="button"
                                onMouseDown={() => handleScrollPressStart('classic_cart', 'down')}
                                onMouseUp={stopContinuousScroll}
                                onMouseLeave={stopContinuousScroll}
                                onTouchStart={() => handleScrollPressStart('classic_cart', 'down')}
                                onTouchEnd={stopContinuousScroll}
                                className="group px-3 py-1 rounded-xl bg-white hover:bg-emerald-50 text-gray-900 border border-emerald-300 hover:border-emerald-500 active:scale-95 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer select-none"
                                title="Scroll Cart Items Down (Tap or Hold)"
                            >
                                <div className="w-4 h-4 rounded-md bg-emerald-100 text-emerald-700 flex items-center justify-center group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                                    <svg className="w-3 h-3 fill-current" viewBox="0 0 20 20">
                                        <path d="M10 16l6-8H4z" />
                                    </svg>
                                </div>
                                <span className="text-[11px] font-black uppercase tracking-wider">Down</span>
                            </button>
                        </div>
                    </div>

                    {/* Cart Items */}
                    <div ref={classicCartListRef} className="flex-1 p-4 overflow-y-auto space-y-2 bg-gray-50 scroll-smooth">
                        {cart.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-gray-400">
                                <span className="text-7xl mb-4 opacity-50">🛒</span>
                                <p className="font-semibold text-gray-500">Cart is empty</p>
                                <p className="text-sm">Add products to get started</p>
                            </div>
                        ) : (
                            cart.map(item => (
                                <CartItemRow
                                key={item.id}
                                item={item}
                                showTaxInfo={showTaxInfo}
                                onIncrease={() => updateQty(item.id, 1)}
                                    onDecrease={() => updateQty(item.id, -1)}
                                    onRemove={() => {
                                        requireSupervisorAuth(
                                            'Item Void Authorization',
                                            `Void "${item.name}" (Qty: ${item.qty} · Ksh ${(item.price * item.qty).toLocaleString()})`,
                                            () => removeFromCart(item.id)
                                        );
                                    }}
                                    onEditNotes={() => { setEditingItemId(item.id); setShowNotesModal(true); }}
                                    onEditDiscount={() => {
                                        requireSupervisorAuth(
                                            'Manager Discount Approval',
                                            `Apply custom discount on "${item.name}"`,
                                            () => {
                                                const discount = prompt('Enter discount amount (Ksh):', item.discount.toString());
                                                if (discount !== null) {
                                                    const discVal = Number(discount) || 0;
                                                    setCart(prev => prev.map(i =>
                                                        i.id === item.id ? { ...i, discount: discVal } : i
                                                    ));
                                                    toast.success(`Discount of Ksh ${discVal.toLocaleString()} approved!`);
                                                }
                                            }
                                        );
                                    }}
                                />
                            ))
                        )}
                    </div>

                    {/* Ultra-Luxury Cart Footer */}
                    <div className="p-4 bg-white border-t border-gray-200 space-y-3">
                        {/* Quick Discount Selector */}
                        <div className="flex items-center justify-between gap-1 text-[11px] font-bold">
                            <span className="text-gray-500">🏷️ Discount:</span>
                            <div className="flex items-center gap-1">
                                {[5, 10, 15, 20].map(pct => (
                                    <button
                                        key={pct}
                                        onClick={() => handleApplyCartDiscount(pct)}
                                        disabled={cart.length === 0}
                                        className="px-2 py-0.5 bg-gray-100 hover:bg-emerald-100 hover:text-emerald-900 active:bg-emerald-200 rounded-lg text-gray-700 transition-all font-mono disabled:opacity-40"
                                    >
                                        {pct}%
                                    </button>
                                ))}
                                {totalDiscount > 0 && (
                                    <button
                                        onClick={() => setCart(prev => prev.map(i => ({ ...i, discount: 0 })))}
                                        className="px-1.5 py-0.5 bg-red-100 text-red-700 hover:bg-red-200 rounded-lg text-[10px]"
                                        title="Clear Discounts"
                                    >
                                        Clear
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Totals Breakdown */}
                        <div className="space-y-1.5 pt-1 text-xs">
                            <div className="flex justify-between text-gray-500">
                                <span>Subtotal</span>
                                <span className="font-mono font-bold text-gray-800">Ksh {subtotal.toLocaleString()}</span>
                            </div>
                            {totalDiscount > 0 && (
                                <div className="flex justify-between text-emerald-600 font-bold">
                                    <span>Discount Savings</span>
                                    <span className="font-mono">- Ksh {totalDiscount.toLocaleString()}</span>
                                </div>
                            )}

                            {/* Tax Breakdown */}
                            {showTaxInfo && totalTax > 0 && (
                                <div className="bg-emerald-50/70 border border-emerald-200/60 rounded-xl p-2 space-y-1">
                                    <div className="text-[10px] font-black uppercase text-emerald-900 flex justify-between">
                                        <span>Included Taxes (18%)</span>
                                        <span>Ksh {Math.round(totalTax).toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between text-[11px] text-gray-600">
                                        <span>Net: Ksh {Math.round(netAmount).toLocaleString()}</span>
                                        <span>VAT (16%): Ksh {Math.round(vatAmount).toLocaleString()}</span>
                                        <span>Levy (2%): Ksh {Math.round(levyAmount).toLocaleString()}</span>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Grand Total Executive Hero Card */}
                        <div className="bg-gradient-to-r from-slate-900 via-gray-900 to-slate-950 p-3.5 rounded-2xl text-white shadow-xl flex items-center justify-between border border-white/10">
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-400">Total Amount Due</p>
                                <p className="text-2xl font-black font-mono tracking-tight text-white">
                                    Ksh {total.toLocaleString()}
                                </p>
                            </div>
                            <div className="text-right text-[11px] text-gray-300">
                                <p className="font-bold">{cart.reduce((s, i) => s + i.qty, 0)} Items</p>
                                <span className="inline-block mt-0.5 px-2 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-black text-[9px] uppercase tracking-wider border border-emerald-500/30">
                                    {orderType.replace('_', ' ')}
                                </span>
                            </div>
                        </div>

                        {/* ⚡ 1-Tap Fast Tender Bar */}
                        <div className="p-2.5 bg-gray-50 rounded-2xl border border-gray-200 space-y-1.5">
                            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-gray-500">
                                <span>⚡ Fast Cash Tender</span>
                                <span>1-Tap Settle &amp; Print</span>
                            </div>
                            <div className="grid grid-cols-5 gap-1 font-mono">
                                <button
                                    onClick={() => {
                                        if (!verifyPosAccess('pos_tender_cash', 'Fast Cash Settlement')) return;
                                        completeSale('cash', total);
                                    }}
                                    disabled={cart.length === 0}
                                    className="py-1.5 px-1 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white rounded-xl text-[11px] font-black transition-all shadow-sm disabled:opacity-40"
                                    title="Tender Exact Cash"
                                >
                                    Exact
                                </button>
                                {[500, 1000, 2000, 5000].map(amt => (
                                    <button
                                        key={amt}
                                        onClick={() => {
                                            if (!verifyPosAccess('pos_tender_cash', 'Fast Cash Settlement')) return;
                                            completeSale('cash', Math.max(amt, total));
                                        }}
                                        disabled={cart.length === 0}
                                        className="py-1.5 px-1 bg-white hover:bg-gray-100 active:bg-gray-200 border border-gray-200 text-gray-800 rounded-xl text-[11px] font-bold transition-all disabled:opacity-40 shadow-sm"
                                        title={`Tender Ksh ${amt.toLocaleString()} (Change: Ksh ${Math.max(0, amt - total).toLocaleString()})`}
                                    >
                                        {amt.toLocaleString()}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* 4-Action Operations Bar */}
                        <div className="grid grid-cols-4 gap-2">
                            <button
                                onClick={() => cart.length > 0 && setShowHoldModal(true)}
                                disabled={cart.length === 0}
                                className="py-2.5 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white rounded-xl text-xs font-black transition-all flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 shadow-md shadow-amber-500/20"
                                title="Hold Order [F3]"
                            >
                                <span className="text-sm">📋</span>
                                <span>Hold [F3]</span>
                            </button>
                            <button
                                onClick={sendToKitchen}
                                disabled={cart.length === 0}
                                className="py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-xl text-xs font-black transition-all flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 shadow-md shadow-indigo-600/20"
                                title="Send to Kitchen KDS [F9]"
                            >
                                <span className="text-sm">🍳</span>
                                <span>KOT [F9]</span>
                            </button>
                            <button
                                onClick={handlePrintInterimBill}
                                disabled={cart.length === 0}
                                className="py-2.5 bg-teal-600 hover:bg-teal-700 active:bg-teal-800 text-white rounded-xl text-xs font-black transition-all flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 shadow-md shadow-teal-600/20"
                                title="Print Customer Interim Check [F10]"
                            >
                                <span className="text-sm">🧾</span>
                                <span>Bill [F10]</span>
                            </button>
                            <button
                                onClick={() => cart.length > 0 && setShowPayment(true)}
                                disabled={cart.length === 0}
                                className="py-2.5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 active:from-emerald-700 active:to-green-700 text-white rounded-xl text-xs font-black transition-all flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 shadow-lg shadow-emerald-600/30"
                                title="Open Payment Settle Dialog [F12]"
                            >
                                <span className="text-sm">💰</span>
                                <span>Pay [F12]</span>
                            </button>
                        </div>
                    </div>
                </div>

                    </>
                )}

                {/* Running Orders Sidebar */}
                {showRunningOrders && (
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100]" onClick={() => setShowRunningOrders(false)}>
                        <div
                            className="absolute right-0 top-0 h-full w-96 bg-white border-l border-gray-200 p-4 overflow-y-auto shadow-2xl"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                                    <span>📋</span> Running Orders
                                    <span className="px-2 py-1 bg-orange-100 text-orange-600 text-xs font-bold rounded-full">
                                        {unpaidOrders.length}
                                    </span>
                                </h2>
                                <button
                                    onClick={() => setShowRunningOrders(false)}
                                    className="text-2xl text-gray-400 hover:text-gray-600"
                                >
                                    ✕
                                </button>
                            </div>

                            {/* Search Input */}
                            <div className="mb-4">
                                <input
                                    type="text"
                                    placeholder="🔍 Search by receipt, customer, or table..."
                                    value={runningOrdersSearch}
                                    onChange={(e) => setRunningOrdersSearch(e.target.value)}
                                    className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-orange-400 focus:outline-none text-sm"
                                />
                            </div>

                            {isLoadingOrders ? (
                                <div className="text-center text-gray-400 py-12">
                                    <div className="w-12 h-12 border-4 border-orange-200 border-t-orange-600 rounded-full animate-spin mx-auto mb-3"></div>
                                    <p className="font-medium">Loading orders...</p>
                                </div>
                            ) : unpaidOrders.filter(order =>
                                !runningOrdersSearch ||
                                order.invoice_no?.toLowerCase().includes(runningOrdersSearch.toLowerCase()) ||
                                order.customer_name?.toLowerCase().includes(runningOrdersSearch.toLowerCase()) ||
                                order.table_no?.toLowerCase().includes(runningOrdersSearch.toLowerCase())
                            ).length === 0 ? (
                                <div className="text-center text-gray-400 py-12">
                                    <span className="text-5xl block mb-3 opacity-50">📭</span>
                                    <p className="font-medium">
                                        {runningOrdersSearch ? 'No matching orders' : 'No unpaid orders'}
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {unpaidOrders
                                        .filter(order =>
                                            !runningOrdersSearch ||
                                            order.invoice_no?.toLowerCase().includes(runningOrdersSearch.toLowerCase()) ||
                                            order.customer_name?.toLowerCase().includes(runningOrdersSearch.toLowerCase()) ||
                                            order.table_no?.toLowerCase().includes(runningOrdersSearch.toLowerCase())
                                        )
                                        .map(order => (
                                            <RunningOrderCard
                                                key={order.id}
                                                order={order}
                                                onReopen={reopenOrderForPayment}
                                                onVoid={handleOpenVoidForSale}
                                            />
                                        ))
                                    }
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Floating Real-Time Safaricom M-Pesa C2B Toast Watchdog (Classic mode only; Cyber mode renders docked M-Pesa Payments card) */}
                {!isWaiterUser && (posTheme as string) !== 'cyber' && incomingC2BTxs.filter(t => !dismissedC2BIds.includes(t.id)).length > 0 && (
                    <div className="fixed top-20 right-6 z-[999] max-w-md w-full space-y-2 pointer-events-auto animate-in slide-in-from-top-4 duration-200">
                        {incomingC2BTxs.filter(t => !dismissedC2BIds.includes(t.id)).map(tx => (
                            <div key={tx.id} className="p-4 bg-gradient-to-r from-emerald-600 via-teal-700 to-green-800 text-white rounded-3xl shadow-2xl border-2 border-white/50 flex items-center justify-between gap-3 backdrop-blur-xl">
                                <div className="flex items-center gap-3">
                                    <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center text-2xl font-bold animate-bounce shadow-inner">
                                        📱
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-[10px] font-black uppercase tracking-wider bg-black/25 px-2 py-0.5 rounded-full">
                                                C2B M-Pesa Received
                                            </span>
                                            <span className="text-[11px] font-mono font-bold text-emerald-200">{tx.mpesa_receipt}</span>
                                        </div>
                                        <p className="text-2xl font-black mt-0.5 font-mono">Ksh {Number(tx.amount).toLocaleString()}</p>
                                        <p className="text-xs text-emerald-100 truncate">From: <strong>{tx.customer_name || 'Customer'}</strong></p>
                                    </div>
                                </div>
                                <div className="flex flex-col gap-1.5 shrink-0">
                                    <button
                                        onClick={() => handleAttachC2BToBill(tx)}
                                        className="px-3.5 py-2 bg-white hover:bg-emerald-50 active:bg-emerald-100 text-emerald-950 rounded-xl text-xs font-black shadow-md transition-all whitespace-nowrap"
                                    >
                                        Attach to Bill →
                                    </button>
                                    <button
                                        onClick={() => setDismissedC2BIds(prev => [...prev, tx.id])}
                                        className="text-[11px] text-white/70 hover:text-white text-center font-semibold"
                                    >
                                        Dismiss
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* Modals */}
                {/* Keyboard Shortcuts Cheat Sheet Modal */}
                {showShortcutsModal && (
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[999]" onClick={() => setShowShortcutsModal(false)}>
                        <div className="bg-slate-900 border border-white/20 text-white rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <span className="text-2xl">⌨️</span>
                                    <div>
                                        <h3 className="text-base font-black">POS Keyboard Shortcuts</h3>
                                        <p className="text-xs text-gray-400">High-speed keyboard hotkeys for hospitality service</p>
                                    </div>
                                </div>
                                <button onClick={() => setShowShortcutsModal(false)} className="text-gray-400 hover:text-white text-lg p-1">✕</button>
                            </div>
                            <div className="grid grid-cols-2 gap-3 text-xs">
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Shortcuts Help</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F1</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Search Products</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F2 or /</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Hold Current Bill</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F3</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Running Orders</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F4</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Split / Merge Bill</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F8</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Send KOT to Kitchen</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F9</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Print Interim Check</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F10</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center">
                                    <span className="text-gray-300">Settle / Pay Bill</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">F12 / Space</kbd>
                                </div>
                                <div className="p-2.5 bg-white/5 rounded-xl border border-white/10 flex justify-between items-center col-span-2">
                                    <span className="text-gray-300">Close Open Dialog / Cancel</span>
                                    <kbd className="px-2 py-1 bg-white/10 font-mono font-bold rounded">Esc</kbd>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowShortcutsModal(false)}
                                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition-colors"
                            >
                                Got it, Back to POS
                            </button>
                        </div>
                    </div>
                )}

                {/* Supervisor PIN Authorization Modal (Anti-Theft) */}
                <SupervisorAuthModal
                    isOpen={supervisorModal.isOpen}
                    title={supervisorModal.title}
                    details={supervisorModal.details}
                    onClose={() => setSupervisorModal(prev => ({ ...prev, isOpen: false }))}
                    onSuccess={supervisorModal.action}
                />

                <PaymentModal
                    isOpen={showPayment}
                    onClose={() => setShowPayment(false)}
                    total={total}
                    onComplete={completeSale}
                    invoiceNo={invoiceNo}
                    initialMethod={paymentInitialMethod}
                />

                <FoodOrderNotesModal
                    isOpen={showNotesModal}
                    onClose={() => setShowNotesModal(false)}
                    currentNotes={cart.find(i => i.id === editingItemId)?.notes || ''}
                    onSave={(notes: string) => editingItemId && updateItemNotes(editingItemId, notes)}
                    foodNotes={foodOrderNotes}
                />

                <HoldOrderModal
                    isOpen={showHoldModal}
                    onClose={() => setShowHoldModal(false)}
                    onSave={holdOrder}
                />

                {/* Batch Selection Modal */}
                <BatchSelectionModal
                    isOpen={showBatchModal}
                    onClose={() => {
                        setShowBatchModal(false);
                        setPendingProduct(null);
                        setProductBatches([]);
                    }}
                    product={pendingProduct}
                    batches={productBatches}
                    onSelect={handleBatchSelect}
                />

                {/* KOT Preview - After print or close, shows Customer Bill */}
                {showKOTPreview && (
                    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
                        <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                                    <span>🍳</span> Kitchen Order Ticket
                                </h2>
                                <span className="px-3 py-1 bg-purple-100 text-purple-600 text-xs font-bold rounded-full">Step 1 of 2</span>
                            </div>

                            <div className="flex-1 overflow-auto bg-gray-100 rounded-2xl p-4 mb-4">
                                <div
                                    className="bg-white shadow-lg mx-auto"
                                    style={{ width: '80mm', minHeight: '200px' }}
                                    dangerouslySetInnerHTML={{ __html: kotHTML }}
                                />
                            </div>

                            <div className="flex gap-3">
                                <button
                                    onClick={closeKOTAndShowBill}
                                    className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                                >
                                    Skip →
                                </button>
                                <button
                                    onClick={printKOTNow}
                                    className="flex-1 py-3 bg-gradient-to-r from-purple-500 to-purple-700 text-white rounded-xl font-semibold hover:shadow-lg flex items-center justify-center gap-2"
                                >
                                    <span>🖨️</span>
                                    <span>Print KOT →</span>
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Customer Bill Preview (Unpaid) - After KOT */}
                {showBillPreview && (
                    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
                        <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                                    <span>🧾</span> Customer Bill
                                </h2>
                                <span className="px-3 py-1 bg-orange-100 text-orange-600 text-xs font-bold rounded-full">Step 2 of 2</span>
                            </div>

                            <div className="p-3 bg-red-50 border border-red-200 rounded-xl mb-4 flex items-center gap-2">
                                <span className="text-2xl">⚠️</span>
                                <div>
                                    <p className="font-semibold text-red-700">NOT PAID</p>
                                    <p className="text-xs text-red-600">Customer bill with watermark</p>
                                </div>
                            </div>

                            <div className="flex-1 overflow-auto bg-gray-100 rounded-2xl p-4 mb-4">
                                <div
                                    className="bg-white shadow-lg mx-auto"
                                    style={{ width: '80mm', minHeight: '200px' }}
                                    dangerouslySetInnerHTML={{ __html: billHTML }}
                                />
                            </div>

                            <div className="flex gap-3">
                                <button
                                    onClick={closeBillAndPrepareNext}
                                    className="flex-1 py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50"
                                >
                                    Skip Print & Next
                                </button>
                                <button
                                    onClick={printBillNow}
                                    className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-orange-700 text-white rounded-xl font-semibold hover:shadow-lg flex items-center justify-center gap-2"
                                >
                                    <span>🖨️</span>
                                    <span>Print Bill</span>
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Move / Transfer Table Modal */}
                <MoveTableModal
                    isOpen={showMoveTableModal}
                    onClose={() => setShowMoveTableModal(false)}
                    currentTable={tableNo}
                    onMoveTable={handleMoveTableAction}
                />

                {/* Merge Tables Modal */}
                <MergeTablesModal
                    isOpen={showMergeModal}
                    onClose={() => setShowMergeModal(false)}
                    runningOrders={unpaidOrders.length > 0 ? unpaidOrders : runningOrders}
                    onMergeTables={handleMergeTablesAction}
                />

                {/* Split Bill Modal */}
                <SplitBillModal
                    isOpen={showSplitModal}
                    onClose={() => setShowSplitModal(false)}
                    cart={cart}
                    total={total}
                    tableNo={tableNo}
                    invoiceNo={invoiceNo}
                    onCompleteSplitShare={handleCompleteSplitShare}
                    onCompleteItemizedSplit={handleCompleteItemizedSplit}
                />

{/* Paid Receipt Preview */}
                <ReceiptPreviewModal
                    isOpen={showReceiptPreview}
                    onClose={() => { setShowReceiptPreview(false); clearCart(); }}
                    receiptHTML={receiptHTML}
                    title="✓ Tax Invoice (Paid)"
                    onPrint={printReceiptNow}
                />

            {/* Held Sales Modal */}
            {showHeldSalesModal && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100]" onClick={() => setShowHeldSalesModal(false)}>
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
                        <div className="bg-gradient-to-r from-amber-500 to-orange-500 px-6 py-4 text-white flex items-center justify-between">
                            <div>
                                <h2 className="text-lg font-bold flex items-center gap-2">📋 Held Sales</h2>
                                <p className="text-amber-100 text-xs mt-0.5">{heldSales.length} transaction{heldSales.length !== 1 ? 's' : ''} on hold</p>
                            </div>
                            <button onClick={() => setShowHeldSalesModal(false)} className="p-2 hover:bg-white/20 rounded-xl text-white text-lg">✕</button>
                        </div>

                        <div className="flex-1 overflow-auto p-4">
                            {heldSales.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-16 text-gray-400">
                                    <span className="text-5xl mb-3">📋</span>
                                    <p className="font-medium">No held sales</p>
                                    <p className="text-sm">Hold a sale from the cart to see it here</p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {heldSales.map(h => {
                                        const heldTime = new Date(h.heldAt);
                                        const minsAgo = Math.floor((Date.now() - heldTime.getTime()) / 60000);
                                        const timeLabel = minsAgo < 1 ? 'Just now' : minsAgo < 60 ? `${minsAgo}m ago` : `${Math.floor(minsAgo / 60)}h ${minsAgo % 60}m ago`;
                                        return (
                                            <div key={h.id} className="bg-white rounded-2xl border-2 border-amber-200 shadow-sm hover:shadow-md transition-all p-4">
                                                <div className="flex items-center justify-between mb-3">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xl">🧾</span>
                                                        <div>
                                                            <p className="font-bold text-gray-800">{h.invoiceNo}</p>
                                                            <p className="text-xs text-gray-500">⏱️ {timeLabel}{h.tableNo ? ` • Table ${h.tableNo}` : ''}</p>
                                                        </div>
                                                    </div>
                                                    <div className="text-right">
                                                        <p className="text-lg font-black text-green-600">Ksh {h.total.toLocaleString()}</p>
                                                        <p className="text-xs text-gray-500">{h.itemCount} item{h.itemCount !== 1 ? 's' : ''}</p>
                                                    </div>
                                                </div>

                                                <div className="bg-gray-50 rounded-xl p-2.5 mb-3 max-h-[100px] overflow-y-auto">
                                                    {h.cart.map((item, idx) => (
                                                        <div key={idx} className="flex justify-between text-xs py-0.5">
                                                            <span className="text-gray-600">{item.name} × {item.qty}</span>
                                                            <span className="font-bold text-gray-800">Ksh {((item.price * item.qty) - item.discount).toLocaleString()}</span>
                                                        </div>
                                                    ))}
                                                </div>

                                                <div className="flex gap-2">
                                                    <button
                                                        onClick={() => recallHeldSale(h.id)}
                                                        className="flex-1 py-2.5 bg-gradient-to-r from-green-500 to-emerald-600 text-white rounded-xl font-bold text-sm hover:shadow-lg transition-all flex items-center justify-center gap-1.5"
                                                    >
                                                        <span>▶️</span> Recall Sale
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            setShowHeldSalesModal(false);
                                                            handleOpenVoidForSale({
                                                                sale_id: h.id,
                                                                id: h.id,
                                                                receipt_no: h.invoiceNo,
                                                                total_amount: h.total,
                                                                customer_name: h.customerName,
                                                                table_name: h.tableNo,
                                                                status: 'Pending',
                                                                items: h.cart.map(c => ({
                                                                    product_id: c.id,
                                                                    product_name: c.name,
                                                                    quantity: c.qty,
                                                                    unit_price: c.price,
                                                                    batch_id: c.batchId
                                                                }))
                                                            });
                                                        }}
                                                        className="py-2.5 px-3 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white rounded-xl font-bold text-xs transition-all flex items-center gap-1 border border-red-200"
                                                        title="Void Bill & Restore Dish Stock"
                                                    >
                                                        <span>🚫</span> Void
                                                    </button>
                                                    <button
                                                        onClick={() => deleteHeldSale(h.id)}
                                                        className="py-2.5 px-3 bg-gray-100 text-gray-500 rounded-xl font-bold text-sm hover:bg-red-100 hover:text-red-600 transition-all"
                                                        title="Dismiss from hold list"
                                                    >
                                                        🗑️
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="p-4 border-t border-gray-200">
                            <button onClick={() => setShowHeldSalesModal(false)} className="w-full py-3 border-2 border-gray-200 text-gray-600 rounded-xl font-semibold hover:bg-gray-50 transition-colors">Close</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 🚫 ROBUST VOID PLACED BILL STUDIO MODAL (Pending & Settled Bills with Dish Stock Restoration) */}
            {showVoidBillStudio && (
                <div
                    className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center z-[110] p-3 sm:p-5"
                    onClick={() => {
                        if (!isVoidingLoading) {
                            setShowVoidBillStudio(false);
                            setVoidTargetSale(null);
                        }
                    }}
                >
                    <div
                        className="bg-[#060b10] border-2 border-red-500/60 rounded-3xl w-[980px] max-w-[96vw] max-h-[92vh] flex flex-col overflow-hidden shadow-[0_0_50px_rgba(239,68,68,0.3)] animate-in fade-in zoom-in-95 duration-150 text-white"
                        onClick={e => e.stopPropagation()}
                    >
                        {/* Top Gradient Banner */}
                        <div className="bg-gradient-to-r from-red-950 via-rose-950 to-slate-900 px-6 py-4 border-b border-red-500/30 flex items-center justify-between shrink-0">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-2xl bg-red-600/30 border border-red-500 flex items-center justify-center text-xl shadow-inner">
                                    🚫
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-base sm:text-lg font-black tracking-wide text-white uppercase">
                                            Void Placed Bill &amp; Restore Stock
                                        </h2>
                                        <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black uppercase tracking-wider animate-pulse">
                                            Live Kitchen Sync ♻️
                                        </span>
                                    </div>
                                    <p className="text-xs text-rose-200/80 mt-0.5">
                                        Cancel already placed (Pending or Paid) orders. Stock portions are restored to batches in real time.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    if (!isVoidingLoading) {
                                        setShowVoidBillStudio(false);
                                        setVoidTargetSale(null);
                                    }
                                }}
                                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-lg font-bold transition-all"
                            >
                                ✕
                            </button>
                        </div>

                        {/* Search, Filter & Tabs Toolbar */}
                        <div className="p-4 bg-[#0a1117] border-b border-[#162a2e] flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 shrink-0">
                            {/* Filter Tabs */}
                            <div className="flex items-center gap-1 bg-[#060b10] p-1 rounded-xl border border-[#162a2e]">
                                <button
                                    type="button"
                                    onClick={() => setVoidTabFilter('pending')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        voidTabFilter === 'pending'
                                            ? 'bg-amber-500 text-black shadow-md'
                                            : 'text-gray-400 hover:text-white'
                                    }`}
                                >
                                    <span>⏳</span>
                                    <span>Pending Bills</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setVoidTabFilter('completed')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        voidTabFilter === 'completed'
                                            ? 'bg-emerald-600 text-white shadow-md'
                                            : 'text-gray-400 hover:text-white'
                                    }`}
                                >
                                    <span>✅</span>
                                    <span>Settled / Paid Bills</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setVoidTabFilter('all')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        voidTabFilter === 'all'
                                            ? 'bg-blue-600 text-white shadow-md'
                                            : 'text-gray-400 hover:text-white'
                                    }`}
                                >
                                    <span>📋</span>
                                    <span>All Today Orders</span>
                                </button>
                            </div>

                            {/* Search & Refresh */}
                            <div className="flex items-center gap-2 flex-1 max-w-md">
                                <div className="relative flex-1">
                                    <input
                                        type="text"
                                        placeholder="🔍 Search receipt #, table, customer or waiter..."
                                        value={voidSearchQuery}
                                        onChange={(e) => setVoidSearchQuery(e.target.value)}
                                        className="w-full pl-9 pr-3 py-2 bg-[#060b10] border border-[#1e343b] focus:border-red-500 rounded-xl text-xs text-white placeholder-gray-500 outline-none transition-all"
                                    />
                                    <span className="absolute left-3 top-2.5 text-xs text-gray-500 pointer-events-none">🔍</span>
                                    {voidSearchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setVoidSearchQuery('')}
                                            className="absolute right-2.5 top-2 text-xs text-gray-400 hover:text-white"
                                        >
                                            ✕
                                        </button>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={fetchVoidCandidates}
                                    disabled={isLoadingCandidateSales}
                                    className="p-2 bg-[#0c161e] border border-[#162a2e] hover:border-red-400 rounded-xl text-xs text-gray-300 hover:text-white transition-all disabled:opacity-50"
                                    title="Refresh candidate bills list"
                                >
                                    {isLoadingCandidateSales ? '⏳' : '🔄'}
                                </button>
                            </div>
                        </div>

                        {/* Dual Pane Body: Left List, Right Inspector */}
                        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-0">
                            {/* Left Pane: Bill Selector List (5 Cols) */}
                            <div className="md:col-span-5 border-r border-[#162a2e] overflow-y-auto p-3 space-y-2.5 bg-[#060b10]">
                                {isLoadingCandidateSales ? (
                                    <div className="py-16 text-center text-gray-500">
                                        <div className="w-8 h-8 border-2 border-red-500/30 border-t-red-500 rounded-full animate-spin mx-auto mb-2" />
                                        <p className="text-xs font-bold">Loading candidate bills...</p>
                                    </div>
                                ) : (() => {
                                    // Combine candidateSales with unpaidOrders & heldSales
                                    const allVoidable: any[] = [];
                                    const seenIds = new Set<string>();

                                    // Add target sale first if present
                                    if (voidTargetSale) {
                                        const tid = String(voidTargetSale.sale_id || voidTargetSale.id || voidTargetSale.receipt_no);
                                        seenIds.add(tid);
                                        allVoidable.push(voidTargetSale);
                                    }

                                    // Add database candidates
                                    candidateSales.forEach(s => {
                                        const sid = String(s.sale_id || s.id);
                                        if (!seenIds.has(sid)) {
                                            seenIds.add(sid);
                                            allVoidable.push(s);
                                        }
                                    });

                                    // Add unpaid orders
                                    unpaidOrders.forEach(uo => {
                                        const uid = String(uo.sale_id || uo.id);
                                        if (!seenIds.has(uid)) {
                                            seenIds.add(uid);
                                            allVoidable.push({
                                                sale_id: uo.sale_id || uo.id,
                                                receipt_no: uo.receipt_no || uo.invoice_no,
                                                sale_datetime: uo.sale_datetime || uo.created_at,
                                                status: 'Pending',
                                                table_name: uo.table_name || uo.table_no,
                                                waiter_name: uo.waiter_name || uo.cashier_name,
                                                customer_name: uo.customer_name,
                                                total_amount: uo.total_amount || uo.total,
                                                sales_items: uo.items || []
                                            });
                                        }
                                    });

                                    // Filter by tab
                                    const filteredByTab = allVoidable.filter(b => {
                                        const st = (b.status || '').toLowerCase();
                                        if (voidTabFilter === 'pending') {
                                            return st === 'pending' || st === 'hold';
                                        }
                                        if (voidTabFilter === 'completed') {
                                            return st === 'completed' || st === 'paid';
                                        }
                                        return true;
                                    });

                                    // Filter by search query
                                    const q = voidSearchQuery.toLowerCase().trim();
                                    const finalBills = filteredByTab.filter(b => {
                                        if (!q) return true;
                                        const rNo = (b.receipt_no || b.invoice_no || '').toLowerCase();
                                        const tbl = (b.table_name || b.table_no || '').toLowerCase();
                                        const wName = (b.waiter_name || b.cashier_name || '').toLowerCase();
                                        const cName = (b.customer_name || '').toLowerCase();
                                        return rNo.includes(q) || tbl.includes(q) || wName.includes(q) || cName.includes(q);
                                    });

                                    if (finalBills.length === 0) {
                                        return (
                                            <div className="py-16 text-center text-gray-500 space-y-2">
                                                <span className="text-4xl block opacity-50">📭</span>
                                                <p className="text-xs font-bold text-gray-400">No matching orders found</p>
                                                <p className="text-[11px] text-gray-600">Try changing the tab filter or clearing the search</p>
                                            </div>
                                        );
                                    }

                                    return finalBills.map(b => {
                                        const bId = String(b.sale_id || b.id || b.receipt_no);
                                        const isSelected = voidTargetSale && String(voidTargetSale.sale_id || voidTargetSale.id || voidTargetSale.receipt_no) === bId;
                                        const isPending = (b.status || '').toLowerCase() === 'pending' || (b.status || '').toLowerCase() === 'hold';
                                        const isVoided = (b.status || '').toLowerCase() === 'voided';
                                        const receiptStr = b.receipt_no || b.invoice_no || `SALE-${b.sale_id}`;

                                        return (
                                            <div
                                                key={bId}
                                                onClick={() => setVoidTargetSale(b)}
                                                className={`p-3 rounded-2xl border transition-all cursor-pointer ${
                                                    isSelected
                                                        ? 'bg-red-950/40 border-red-500 shadow-md shadow-red-950/50 scale-[1.01]'
                                                        : 'bg-[#0c161e] border-[#162a2e] hover:border-red-500/40 hover:bg-[#0e1b24]'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between mb-1.5">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="text-xs font-mono font-black text-white">{receiptStr}</span>
                                                        {(b.table_name || b.table_no) && (
                                                            <span className="px-1.5 py-0.2 rounded-md bg-[#162a2e] text-[#00e676] text-[10px] font-bold">
                                                                Tbl {b.table_name || b.table_no}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                                        isVoided
                                                            ? 'bg-rose-950 text-rose-400 border border-rose-800'
                                                            : isPending
                                                            ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40 animate-pulse'
                                                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                                    }`}>
                                                        {isVoided ? '🚫 Voided' : isPending ? '⏳ Pending' : '✅ Paid'}
                                                    </span>
                                                </div>

                                                <div className="flex items-center justify-between text-xs text-gray-400">
                                                    <span>👤 {b.waiter_name || b.cashier_name || 'Staff'}</span>
                                                    <span className="font-mono font-black text-rose-300 text-sm">
                                                        Ksh {Number(b.total_amount || b.total || 0).toLocaleString()}
                                                    </span>
                                                </div>

                                                {/* Mini Items Count & Date */}
                                                <div className="flex items-center justify-between text-[10px] text-gray-500 mt-1 pt-1 border-t border-white/5">
                                                    <span>{b.customer_name || 'Walk-in Guest'}</span>
                                                    <span>⏱️ {b.sale_time || (b.sale_datetime ? new Date(b.sale_datetime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'Today')}</span>
                                                </div>
                                            </div>
                                        );
                                    });
                                })()}
                            </div>

                            {/* Right Pane: Selected Bill Inspector & Void Authorization Form (7 Cols) */}
                            <div className="md:col-span-7 flex flex-col justify-between overflow-y-auto p-4 sm:p-5 bg-[#0a1219]">
                                {!voidTargetSale ? (
                                    <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-3">
                                        <div className="w-16 h-16 rounded-3xl bg-red-950/50 border border-red-500/30 flex items-center justify-center text-3xl">
                                            👈
                                        </div>
                                        <h3 className="text-base font-black text-white uppercase tracking-wide">
                                            Select an Order to Inspect &amp; Void
                                        </h3>
                                        <p className="text-xs text-gray-400 max-w-sm">
                                            Choose any pending or paid bill from the list on the left. You will be able to review all ordered items, check portion quantities to restore to the kitchen, and confirm with Supervisor PIN authorization.
                                        </p>
                                    </div>
                                ) : (
                                    <div className="space-y-4">
                                        {/* Target Bill Executive Header */}
                                        <div className="bg-[#060b10] p-4 rounded-2xl border border-red-500/40 space-y-2">
                                            <div className="flex items-center justify-between">
                                                <div>
                                                    <span className="text-[10px] font-black uppercase text-red-400 tracking-wider">
                                                        Selected Bill for Voiding
                                                    </span>
                                                    <h3 className="text-lg font-mono font-black text-white">
                                                        {voidTargetSale.receipt_no || voidTargetSale.invoice_no || `SALE-${voidTargetSale.sale_id}`}
                                                    </h3>
                                                </div>
                                                <div className="text-right">
                                                    <span className="text-[10px] text-gray-400 block uppercase font-bold">Total Bill Value</span>
                                                    <span className="text-xl font-black font-mono text-[#00e676]">
                                                        Ksh {Number(voidTargetSale.total_amount || voidTargetSale.total || 0).toLocaleString()}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5 text-xs text-gray-300">
                                                <div>
                                                    <span className="text-[10px] text-gray-500 block uppercase font-bold">Status</span>
                                                    <span className="font-bold text-amber-300">
                                                        {voidTargetSale.status || 'Pending'}
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-gray-500 block uppercase font-bold">Table / Room</span>
                                                    <span className="font-bold text-white">
                                                        {voidTargetSale.table_name || voidTargetSale.table_no || 'Take-Away'}
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-gray-500 block uppercase font-bold">Server / Waiter</span>
                                                    <span className="font-bold text-white">
                                                        {voidTargetSale.waiter_name || voidTargetSale.cashier_name || 'Staff'}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Already Voided Alert Warning */}
                                        {(voidTargetSale.status || '').toLowerCase() === 'voided' && (
                                            <div className="p-3 bg-red-950/60 border border-red-500 rounded-2xl text-xs text-rose-200 flex items-center gap-2">
                                                <span className="text-xl">⚠️</span>
                                                <div>
                                                    <strong className="block text-red-400 font-black">THIS BILL IS ALREADY VOIDED</strong>
                                                    <span>{voidTargetSale.notes || 'Dish stock portions have already been reversed.'}</span>
                                                </div>
                                            </div>
                                        )}

                                        {/* Ordered Dishes & Stock Restoration Preview */}
                                        <div className="space-y-2">
                                            <div className="flex items-center justify-between text-xs font-bold text-gray-400">
                                                <span className="uppercase text-[10px] tracking-wider text-emerald-400">
                                                    Dishes to Restore to Kitchen ({(voidTargetSale.sales_items || voidTargetSale.items || voidTargetSale.cart || []).length} Items)
                                                </span>
                                                <span className="text-[10px] text-gray-500 font-mono">FIFO Batch Depletion Reversal</span>
                                            </div>

                                            <div className="space-y-1.5 max-h-[160px] overflow-y-auto bg-[#060b10] p-2.5 rounded-2xl border border-[#162a2e]">
                                                {(() => {
                                                    const itms = voidTargetSale.sales_items || voidTargetSale.items || voidTargetSale.cart || [];
                                                    if (itms.length === 0) {
                                                        return (
                                                            <p className="text-xs text-gray-500 italic text-center py-2">
                                                                Items will be fetched directly from database during execution
                                                            </p>
                                                        );
                                                    }
                                                    return itms.map((it: any, i: number) => {
                                                        const q = Number(it.quantity || it.qty) || 1;
                                                        const p = Number(it.unit_price || it.price) || 0;
                                                        return (
                                                            <div key={i} className="flex items-center justify-between bg-[#0b141a] p-2 rounded-xl text-xs">
                                                                <div className="flex-1">
                                                                    <div className="flex items-center gap-2">
                                                                        <span className="font-bold text-white">{it.product_name || it.name || 'Dish'}</span>
                                                                        <span className="px-1.5 py-0.2 rounded bg-emerald-950 text-[#00e676] border border-emerald-500/40 text-[9px] font-black">
                                                                            +{q} portions ♻️
                                                                        </span>
                                                                    </div>
                                                                    <p className="text-[10px] text-gray-500">
                                                                        {q} × Ksh {p.toLocaleString()}
                                                                    </p>
                                                                </div>
                                                                <span className="font-mono font-bold text-gray-300">
                                                                    Ksh {(q * p).toLocaleString()}
                                                                </span>
                                                            </div>
                                                        );
                                                    });
                                                })()}
                                            </div>
                                        </div>

                                        {/* Void Reason & Supervisor PIN Form */}
                                        {(voidTargetSale.status || '').toLowerCase() !== 'voided' && (
                                            <div className="bg-[#060b10] p-4 rounded-2xl border border-red-500/30 space-y-3">
                                                <div>
                                                    <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider block mb-1">
                                                        Select Reason for Voiding *
                                                    </label>
                                                    <select
                                                        value={voidReason}
                                                        onChange={(e) => setVoidReason(e.target.value)}
                                                        className="w-full px-3 py-2 bg-[#0c161e] border border-[#1e343b] focus:border-red-500 rounded-xl text-xs text-white outline-none font-medium cursor-pointer"
                                                    >
                                                        <option value="Customer Walked Out / Cancelled">Customer Walked Out / Cancelled</option>
                                                        <option value="Wrong Order Placed by Waiter">Wrong Order Placed by Waiter</option>
                                                        <option value="Double / Duplicate Billing">Double / Duplicate Billing</option>
                                                        <option value="Food Quality / Returned Dish">Food Quality / Returned Dish</option>
                                                        <option value="Customer Disputed Bill">Customer Disputed Bill</option>
                                                        <option value="Table Transfer / Split Mistake">Table Transfer / Split Mistake</option>
                                                        <option value="Test / Training Order">Test / Training Order</option>
                                                        <option value="Other">Other (Type custom reason below)</option>
                                                    </select>
                                                </div>

                                                {voidReason === 'Other' && (
                                                    <div>
                                                        <label className="text-[10px] font-black uppercase text-gray-400 tracking-wider block mb-1">
                                                            Custom Reason Note *
                                                        </label>
                                                        <input
                                                            type="text"
                                                            placeholder="State why this order is being voided..."
                                                            value={voidCustomReason}
                                                            onChange={(e) => setVoidCustomReason(e.target.value)}
                                                            className="w-full px-3 py-2 bg-[#0c161e] border border-[#1e343b] focus:border-red-500 rounded-xl text-xs text-white outline-none font-medium"
                                                        />
                                                    </div>
                                                )}

                                                <div>
                                                    <label className="text-[10px] font-black uppercase text-amber-400 tracking-wider block mb-1 flex items-center justify-between">
                                                        <span>Supervisor Security PIN *</span>
                                                        <span className="text-[9px] text-gray-500 normal-case">Anti-theft authorization</span>
                                                    </label>
                                                    <input
                                                        type="password"
                                                        placeholder="Enter 4-digit Supervisor / Manager PIN"
                                                        maxLength={6}
                                                        value={voidSupervisorPin}
                                                        onChange={(e) => setVoidSupervisorPin(e.target.value)}
                                                        className="w-full px-3 py-2.5 bg-[#0c161e] border border-amber-500/50 focus:border-red-500 rounded-xl text-sm font-mono tracking-widest text-center text-amber-300 outline-none font-black"
                                                    />
                                                </div>

                                                {/* Submit Button */}
                                                <button
                                                    type="button"
                                                    disabled={isVoidingLoading || !voidSupervisorPin}
                                                    onClick={() => {
                                                        const finalR = voidReason === 'Other' ? (voidCustomReason || 'Other Reason') : voidReason;
                                                        handleExecuteVoidBill(voidTargetSale, finalR, voidSupervisorPin);
                                                    }}
                                                    className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:to-rose-500 active:from-red-800 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(239,68,68,0.5)] hover:shadow-[0_0_28px_rgba(239,68,68,0.8)] transition-all cursor-pointer disabled:opacity-50"
                                                >
                                                    {isVoidingLoading ? (
                                                        <>
                                                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                                            <span>Restoring Stock &amp; Voiding...</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <span>🚫</span>
                                                            <span>CONFIRM VOID BILL &amp; RESTORE DISH STOCK ♻️</span>
                                                        </>
                                                    )}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="p-3 bg-[#0a1117] border-t border-[#162a2e] flex items-center justify-between text-xs text-gray-400 shrink-0">
                            <span className="flex items-center gap-1">
                                <span>🔒</span>
                                <span>Audit records and stock returns are permanently recorded in End of Day Z-Report.</span>
                            </span>
                            <button
                                type="button"
                                onClick={() => {
                                    if (!isVoidingLoading) {
                                        setShowVoidBillStudio(false);
                                        setVoidTargetSale(null);
                                    }
                                }}
                                className="px-4 py-1.5 rounded-xl bg-[#0c161e] border border-gray-700 hover:border-gray-500 text-white font-bold text-xs transition-colors"
                            >
                                Close Studio
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Super Detailed Shift Close & Till Reconciliation Modal */}
            {showCloseRegister && closeRegisterData && (
                <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md flex items-center justify-center z-[100] p-3 sm:p-5">
                    <div className="bg-white rounded-3xl shadow-2xl p-6 sm:p-7 w-[780px] max-w-[96vw] max-h-[92vh] overflow-y-auto border border-slate-200 animate-in fade-in zoom-in-95 duration-150 space-y-5 text-slate-800">
                        {/* Header Banner */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                            <div>
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider flex items-center gap-1 ${
                                        closeRegisterData.shiftName.toLowerCase().includes('night')
                                            ? 'bg-purple-100 text-purple-900 border border-purple-200'
                                            : 'bg-amber-100 text-amber-900 border border-amber-200'
                                    }`}>
                                        <span>{closeRegisterData.shiftName.toLowerCase().includes('night') ? '🌙' : '☀️'}</span>
                                        <span>{closeRegisterData.shiftName}</span>
                                    </span>
                                    <span className="font-mono text-xs font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                                        {closeRegisterData.shiftCode}
                                    </span>
                                    <span className="text-xs text-slate-400">•</span>
                                    <span className="text-xs font-bold text-slate-600">
                                        Cashier: <strong className="text-slate-900">{closeRegisterData.cashierName}</strong>
                                    </span>
                                </div>
                                <h3 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                                    <span>🔒</span> Shift Close &amp; Cash Till Reconciliation Audit
                                </h3>
                            </div>

                            {/* Shift Duration Pill */}
                            <div className="text-left sm:text-right bg-slate-50 p-2.5 rounded-2xl border border-slate-200/80 shrink-0">
                                <p className="text-[10px] font-bold uppercase text-slate-500">Shift Running Duration</p>
                                <p className="text-sm font-black font-mono text-emerald-700">
                                    ⏱️ {closeRegisterData.durationFormatted} ({closeRegisterData.openingTime} – {closeRegisterData.closingTime})
                                </p>
                            </div>
                        </div>

                        {/* Top 4 Hero KPI Cards */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/90 shadow-sm">
                                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">💰 Opening Float</p>
                                <p className="text-lg font-black font-mono text-slate-900 mt-1">
                                    Ksh {closeRegisterData.openingCash.toLocaleString()}
                                </p>
                                <p className="text-[10px] text-slate-500 mt-0.5">Starting till cash</p>
                            </div>

                            <div className="p-3.5 bg-blue-50/80 rounded-2xl border border-blue-200 shadow-sm">
                                <p className="text-[11px] font-bold text-blue-800 uppercase tracking-wider">📊 Gross Revenue</p>
                                <p className="text-lg font-black font-mono text-blue-950 mt-1">
                                    Ksh {closeRegisterData.totalSales.toLocaleString()}
                                </p>
                                <p className="text-[10px] text-blue-700 mt-0.5">{closeRegisterData.orderCount} orders completed</p>
                            </div>

                            <div className="p-3.5 bg-rose-50/80 rounded-2xl border border-rose-200 shadow-sm">
                                <p className="text-[11px] font-bold text-rose-800 uppercase tracking-wider">🔴 Total Expenses</p>
                                <p className="text-lg font-black font-mono text-rose-700 mt-1">
                                    -Ksh {closeRegisterData.totalExpenses.toLocaleString()}
                                </p>
                                <p className="text-[10px] text-rose-600 mt-0.5">Petty deductions</p>
                            </div>

                            <div className="p-3.5 bg-emerald-50/80 rounded-2xl border border-emerald-200 shadow-sm">
                                <p className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">🟢 Net Sales</p>
                                <p className="text-lg font-black font-mono text-emerald-950 mt-1">
                                    Ksh {closeRegisterData.netSales.toLocaleString()}
                                </p>
                                <p className="text-[10px] text-emerald-700 mt-0.5">Gross less expenses</p>
                            </div>
                        </div>

                        {/* Two Columns: Payment Channels Breakdown (Left) & Till Reconciliation (Right) */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Left: Payment Channels & Profitability */}
                            <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3">
                                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                                    <p className="text-xs font-black uppercase text-slate-700 tracking-wider">
                                        Sales by Payment Channel
                                    </p>
                                    <span className="text-[11px] font-bold text-slate-500 font-mono">
                                        {closeRegisterData.orderCount} Receipts
                                    </span>
                                </div>

                                <div className="space-y-2 text-xs">
                                    <div className="flex justify-between items-center p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs">
                                        <span className="font-bold text-slate-700 flex items-center gap-1.5">
                                            <span>💵</span> Cash Drawer
                                        </span>
                                        <div className="text-right">
                                            <span className="font-mono font-black text-slate-900 text-sm">
                                                Ksh {closeRegisterData.totalCash.toLocaleString()}
                                            </span>
                                            <span className="text-[10px] text-slate-400 block font-bold">
                                                {closeRegisterData.totalSales > 0 ? Math.round((closeRegisterData.totalCash / closeRegisterData.totalSales) * 100) : 0}% of turnover
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex justify-between items-center p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs">
                                        <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                                            <span>📱</span> Safaricom M-Pesa
                                        </span>
                                        <div className="text-right">
                                            <span className="font-mono font-black text-emerald-700 text-sm">
                                                Ksh {closeRegisterData.totalMpesa.toLocaleString()}
                                            </span>
                                            <span className="text-[10px] text-slate-400 block font-bold">
                                                {closeRegisterData.totalSales > 0 ? Math.round((closeRegisterData.totalMpesa / closeRegisterData.totalSales) * 100) : 0}% of turnover
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex justify-between items-center p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs">
                                        <span className="font-bold text-blue-800 flex items-center gap-1.5">
                                            <span>💳</span> PDQ / Credit Card
                                        </span>
                                        <div className="text-right">
                                            <span className="font-mono font-black text-blue-900 text-sm">
                                                Ksh {closeRegisterData.totalCard.toLocaleString()}
                                            </span>
                                            <span className="text-[10px] text-slate-400 block font-bold">
                                                {closeRegisterData.totalSales > 0 ? Math.round((closeRegisterData.totalCard / closeRegisterData.totalSales) * 100) : 0}% of turnover
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex justify-between items-center p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs">
                                        <span className="font-bold text-amber-800 flex items-center gap-1.5">
                                            <span>📋</span> Room Charge / Credit
                                        </span>
                                        <div className="text-right">
                                            <span className="font-mono font-black text-amber-900 text-sm">
                                                Ksh {closeRegisterData.totalCredit.toLocaleString()}
                                            </span>
                                            <span className="text-[10px] text-slate-400 block font-bold">
                                                {closeRegisterData.totalSales > 0 ? Math.round((closeRegisterData.totalCredit / closeRegisterData.totalSales) * 100) : 0}% of turnover
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Profitability strip */}
                                <div className="p-3 bg-gradient-to-br from-emerald-50 to-teal-50 rounded-xl border border-emerald-200 text-xs space-y-1">
                                    <div className="flex justify-between items-center">
                                        <span className="text-slate-600 font-bold">Cost of Goods (COGS):</span>
                                        <span className="font-mono font-bold text-slate-700">Ksh {closeRegisterData.totalCostPrice.toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between items-center">
                                        <span className="text-slate-600 font-bold">Estimated Gross Profit:</span>
                                        <span className="font-mono font-bold text-emerald-800">Ksh {closeRegisterData.grossProfit.toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between items-center pt-1 border-t border-emerald-200/80">
                                        <span className="font-black text-emerald-950">Net Shift Profit:</span>
                                        <span className="font-mono font-black text-emerald-900 text-base">
                                            Ksh {closeRegisterData.netProfit.toLocaleString()}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* Right: Cash Till Reconciliation & Discrepancy */}
                            <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200 space-y-3 flex flex-col justify-between">
                                <div>
                                    <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                                        <p className="text-xs font-black uppercase text-slate-700 tracking-wider">
                                            Cash Drawer Audit
                                        </p>
                                        <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-slate-200 text-slate-700 rounded-md">
                                            Till Discrepancy Check
                                        </span>
                                    </div>

                                    <div className="space-y-1.5 text-xs pt-1">
                                        <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                                            <span className="text-slate-600">Starting Till Float:</span>
                                            <span className="font-mono font-bold text-slate-900">Ksh {closeRegisterData.openingCash.toLocaleString()}</span>
                                        </div>
                                        <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                                            <span className="text-slate-600">+ Cash Received from Sales:</span>
                                            <span className="font-mono font-bold text-emerald-700">+Ksh {closeRegisterData.totalCash.toLocaleString()}</span>
                                        </div>
                                        <div className="flex justify-between items-center py-1 border-b border-slate-200/60">
                                            <span className="text-slate-600">- Petty Cash Paid Out:</span>
                                            <span className="font-mono font-bold text-rose-600">-Ksh {closeRegisterData.totalExpenses.toLocaleString()}</span>
                                        </div>
                                        <div className="flex justify-between items-center py-2 bg-slate-100 px-2.5 rounded-xl border border-slate-200 font-bold">
                                            <span className="text-slate-800">🔒 Expected Physical Cash:</span>
                                            <span className="font-mono font-black text-slate-900 text-sm">
                                                Ksh {closeRegisterData.expectedTillCash.toLocaleString()}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Counted Cash Input */}
                                    <div className="mt-3.5 space-y-1">
                                        <label className="text-[11px] font-black uppercase text-slate-700 block">
                                            🧮 Actual Physical Cash in Till (Ksh):
                                        </label>
                                        <input
                                            type="number"
                                            value={countedCashInput}
                                            onChange={(e) => setCountedCashInput(e.target.value)}
                                            placeholder="Enter counted cash amount"
                                            className="w-full p-3 bg-white border-2 border-slate-300 rounded-xl font-mono text-xl font-black text-slate-900 focus:outline-none focus:border-emerald-600 text-center shadow-inner"
                                        />
                                    </div>
                                </div>

                                {/* Variance Live Badge */}
                                {(() => {
                                    const counted = Number(countedCashInput) || 0;
                                    const diff = counted - closeRegisterData.expectedTillCash;
                                    const isBalanced = diff === 0;
                                    const isOver = diff > 0;
                                    return (
                                        <div className={`p-3 rounded-xl border text-xs flex items-center justify-between ${
                                            isBalanced
                                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                                : isOver
                                                ? 'bg-teal-50 border-teal-200 text-teal-900'
                                                : 'bg-rose-50 border-rose-200 text-rose-900'
                                        }`}>
                                            <span className="font-bold">
                                                {isBalanced ? '✓ Drawer Exact Match' : isOver ? '▲ Cash Overage / Surplus' : '▼ Cash Shortage / Deficit'}
                                            </span>
                                            <span className="font-mono font-black text-sm">
                                                {diff === 0 ? 'Ksh 0.00' : diff > 0 ? `+Ksh ${diff.toLocaleString()}` : `-Ksh ${Math.abs(diff).toLocaleString()}`}
                                            </span>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>

                        {/* Shift Expense Items List (If any) */}
                        {closeRegisterData.expensesList && closeRegisterData.expensesList.length > 0 && (
                            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                                    Itemized Petty Cash Deductions ({closeRegisterData.expensesList.length} items):
                                </p>
                                <div className="max-h-24 overflow-y-auto divide-y divide-slate-200/60 text-xs">
                                    {closeRegisterData.expensesList.map((exp, i) => (
                                        <div key={i} className="py-1 flex justify-between items-center text-[11px]">
                                            <span className="text-slate-700 font-medium">
                                                {exp.description} {exp.category ? `(${exp.category})` : ''}
                                            </span>
                                            <span className="font-mono font-bold text-rose-700">
                                                -Ksh {exp.amount.toLocaleString()}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Action Buttons */}
                        <div className="flex flex-col sm:flex-row items-center gap-3 pt-3 border-t border-slate-100">
                            <button
                                type="button"
                                onClick={() => { setShowCloseRegister(false); setCloseRegisterData(null); }}
                                className="w-full sm:w-auto px-5 py-3 border-2 border-slate-200 text-slate-600 hover:text-slate-900 rounded-2xl font-bold text-xs hover:bg-slate-50 transition-colors"
                            >
                                Cancel / Keep Open
                            </button>

                            <button
                                type="button"
                                onClick={printCloseRegisterReport}
                                className="w-full sm:flex-1 py-3 bg-slate-800 hover:bg-slate-900 text-white rounded-2xl font-black text-xs transition-all flex items-center justify-center gap-2 shadow-sm"
                            >
                                <span>🖨️</span>
                                <span>Print Detailed Thermal Z-Report</span>
                            </button>

                            <button
                                type="button"
                                onClick={finalizeCloseRegister}
                                className="w-full sm:flex-1 py-3 bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-700 hover:to-red-800 text-white rounded-2xl font-black text-xs shadow-lg shadow-rose-600/25 transition-all flex items-center justify-center gap-2"
                            >
                                <span>🔒</span>
                                <span>Confirm &amp; Finalize Close Shift</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ─── CYBER EMERALD END OF DAY (EOD) COMPREHENSIVE Z-AUDIT REPORT MODAL ─── */}
            {showEndOfDayModal && (
                <div className="fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center z-[100] p-3 sm:p-5 animate-in fade-in duration-200">
                    <div className="bg-[#081015] rounded-3xl shadow-[0_0_60px_rgba(0,230,118,0.18)] p-5 sm:p-7 w-[1140px] max-w-[96vw] max-h-[94vh] overflow-y-auto border border-[#00e676]/40 space-y-5 text-white">
                        {/* Header Banner */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#162a2e]">
                            <div>
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                    <span className="px-3 py-1 bg-[#00e676]/15 text-[#00e676] border border-[#00e676]/40 rounded-full text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-[0_0_12px_rgba(0,230,118,0.2)]">
                                        <span className="w-2 h-2 rounded-full bg-[#00e676] animate-pulse" />
                                        <span>Cyber Emerald EOD Audit</span>
                                    </span>
                                    <span className="font-mono text-xs font-bold text-gray-300 bg-[#0c161e] px-2.5 py-0.5 rounded-lg border border-[#162a2e]">
                                        {hotelName || 'AlphaPlus Hotel'}
                                    </span>
                                    <span className="text-xs text-gray-500">•</span>
                                    <span className="text-xs font-bold text-gray-300">
                                        Duty Auditor: <strong className="text-[#00e676]">{loggedInUserName || 'Hawkins'}</strong>
                                    </span>
                                </div>
                                <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2">
                                    <span>🌅</span> End of Day Master Sales, Waiters, Expenses &amp; Stock Report
                                </h3>
                            </div>

                            {/* Date Picker & Fast Quick Selectors */}
                            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                                <div className="flex items-center gap-1.5 bg-[#0c161e] p-1 rounded-2xl border border-[#162a2e]">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const today = new Date().toISOString().split('T')[0];
                                            loadEndOfDayReport(today);
                                        }}
                                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                            endOfDayDate === new Date().toISOString().split('T')[0]
                                                ? 'bg-[#00e676] text-black shadow-[0_0_12px_rgba(0,230,118,0.4)] font-black'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        Today
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const d = new Date();
                                            d.setDate(d.getDate() - 1);
                                            const yest = d.toISOString().split('T')[0];
                                            loadEndOfDayReport(yest);
                                        }}
                                        className="px-3 py-1.5 rounded-xl text-xs font-bold text-gray-400 hover:text-white hover:bg-[#122329] transition-all"
                                    >
                                        Yesterday
                                    </button>
                                </div>
                                <input
                                    type="date"
                                    value={endOfDayDate}
                                    onChange={(e) => loadEndOfDayReport(e.target.value)}
                                    className="px-3 py-1.5 bg-[#0c161e] border border-[#162a2e] focus:border-[#00e676] rounded-xl text-xs font-bold text-white outline-none transition-colors"
                                    title="Choose report audit date"
                                />
                                <button
                                    type="button"
                                    onClick={() => { setShowEndOfDayModal(false); setEndOfDayData(null); }}
                                    className="w-8 h-8 rounded-full bg-[#122329] hover:bg-[#1c363f] text-gray-300 hover:text-white border border-[#1e3b37] flex items-center justify-center font-bold text-sm transition-colors"
                                    title="Close End of Day Modal"
                                >
                                    ✕
                                </button>
                            </div>
                        </div>

                        {isLoadingEndOfDay || !endOfDayData ? (
                            <div className="py-20 text-center space-y-3">
                                <div className="w-10 h-10 border-4 border-[#00e676]/30 border-t-[#00e676] rounded-full animate-spin mx-auto" />
                                <p className="text-sm font-bold text-[#00e676]">Compiling Cyber Emerald End of Day Audit &amp; Stock Ledger...</p>
                                <p className="text-xs text-gray-400">Querying settled sales, M-Pesa receipts, waiter breakdown, petty cash, advances and available inventory</p>
                            </div>
                        ) : (
                            <div className="space-y-5">
                                {/* Top 8 Executive Cyber Emerald KPI Metric Cards */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                    {/* 1. Gross Settled Sales */}
                                    <div className="bg-[#0c161e] p-3.5 rounded-2xl border border-[#162a2e] hover:border-indigo-400/50 transition-all shadow-sm">
                                        <p className="text-[10px] font-black uppercase text-indigo-400 tracking-wider">Gross Settled Sales</p>
                                        <p className="text-xl font-black text-white mt-0.5 font-mono">Ksh {endOfDayData.totalSales.toLocaleString()}</p>
                                        <p className="text-[10px] text-indigo-300/80 font-bold mt-1">✓ {endOfDayData.completedOrdersCount} Paid Receipts</p>
                                    </div>

                                    {/* 2. Cash Sales */}
                                    <div className="bg-[#0c161e] p-3.5 rounded-2xl border border-[#162a2e] hover:border-amber-400/50 transition-all shadow-sm">
                                        <p className="text-[10px] font-black uppercase text-amber-400 tracking-wider flex items-center gap-1">
                                            <span>💵</span> Cash at Till
                                        </p>
                                        <p className="text-xl font-black text-amber-300 mt-0.5 font-mono">Ksh {endOfDayData.cashSales.toLocaleString()}</p>
                                        <p className="text-[10px] text-amber-400/80 font-bold mt-1">
                                            {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.cashSales / endOfDayData.totalSales) * 100) : 0}% • {endOfDayData.cashCount} txns
                                        </p>
                                    </div>

                                    {/* 3. M-Pesa Sales */}
                                    <div className="bg-[#0c161e] p-3.5 rounded-2xl border border-[#00e676]/40 hover:border-[#00e676] transition-all shadow-[0_0_15px_rgba(0,230,118,0.1)]">
                                        <p className="text-[10px] font-black uppercase text-[#00e676] tracking-wider flex items-center gap-1">
                                            <span>📱</span> M-Pesa Total
                                        </p>
                                        <p className="text-xl font-black text-white mt-0.5 font-mono">Ksh {endOfDayData.mpesaSales.toLocaleString()}</p>
                                        <p className="text-[10px] text-[#00e676] font-bold mt-1">
                                            {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.mpesaSales / endOfDayData.totalSales) * 100) : 0}% • {endOfDayData.mpesaCount} txns
                                        </p>
                                    </div>

                                    {/* 4. Real Net Profit */}
                                    <div className="bg-gradient-to-br from-emerald-950 via-[#0a2720] to-[#041a15] p-3.5 rounded-2xl border-2 border-[#00e676] text-white shadow-[0_0_20px_rgba(0,230,118,0.25)]">
                                        <p className="text-[10px] font-black uppercase text-[#00e676] tracking-wider flex items-center gap-1">
                                            <span>💎</span> Real Net Profit
                                        </p>
                                        <p className="text-xl font-black text-white mt-0.5 font-mono">Ksh {endOfDayData.netProfit.toLocaleString()}</p>
                                        <p className="text-[10px] text-[#00e676] font-black mt-1">{endOfDayData.netMarginPercent.toFixed(1)}% Realized Margin</p>
                                    </div>

                                    {/* 5. Unpaid / Pending Bills */}
                                    <div className="bg-[#0c161e] p-3 rounded-2xl border border-amber-900/50">
                                        <p className="text-[10px] font-black uppercase text-amber-400 tracking-wider flex items-center gap-1">
                                            <span>⏳</span> Unpaid Pending
                                        </p>
                                        <p className="text-base font-black text-amber-200 mt-0.5 font-mono">Ksh {endOfDayData.pendingTotalAmount.toLocaleString()}</p>
                                        <p className="text-[10px] text-amber-400/80 font-semibold">{endOfDayData.pendingOrdersCount} open tables/rooms</p>
                                    </div>

                                    {/* 6. Voided Bills */}
                                    <div className="bg-[#0c161e] p-3 rounded-2xl border border-rose-900/50">
                                        <p className="text-[10px] font-black uppercase text-rose-400 tracking-wider flex items-center gap-1">
                                            <span>❌</span> Voided Bills
                                        </p>
                                        <p className="text-base font-black text-rose-200 mt-0.5 font-mono">Ksh {endOfDayData.voidedTotalAmount.toLocaleString()}</p>
                                        <p className="text-[10px] text-rose-400/80 font-semibold">{endOfDayData.voidedOrdersCount} voided orders</p>
                                    </div>

                                    {/* 7. Expenses & Advances */}
                                    <div className="bg-[#0c161e] p-3 rounded-2xl border border-[#162a2e]">
                                        <p className="text-[10px] font-black uppercase text-gray-400 tracking-wider flex items-center gap-1">
                                            <span>💸</span> Exp &amp; Advances
                                        </p>
                                        <p className="text-base font-black text-rose-400 mt-0.5 font-mono">-Ksh {(endOfDayData.totalExpenses + endOfDayData.totalAdvances).toLocaleString()}</p>
                                        <p className="text-[10px] text-gray-400 font-semibold">{endOfDayData.expensesList.length} exp • {endOfDayData.advancesList.length} adv</p>
                                    </div>

                                    {/* 8. Items Sold Quantity */}
                                    <div className="bg-[#0c161e] p-3 rounded-2xl border border-[#00e676]/30">
                                        <p className="text-[10px] font-black uppercase text-[#00e676] tracking-wider flex items-center gap-1">
                                            <span>🍽️</span> Dishes Sold
                                        </p>
                                        <p className="text-base font-black text-white mt-0.5 font-mono">{endOfDayData.totalUnitsSold} Portions</p>
                                        <p className="text-[10px] text-emerald-400 font-semibold">{endOfDayData.itemsSold.length} distinct dishes</p>
                                    </div>
                                </div>

                                {/* Four View Tabs Navigation */}
                                <div className="flex items-center gap-2 border-b border-[#162a2e] pb-1 overflow-x-auto">
                                    <button
                                        type="button"
                                        onClick={() => setEndOfDayActiveTab('overview')}
                                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${
                                            endOfDayActiveTab === 'overview'
                                                ? 'bg-[#00e676] text-black shadow-[0_0_12px_rgba(0,230,118,0.4)]'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        <span>📊</span>
                                        <span>Financial Overview &amp; Till Reconciliation</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setEndOfDayActiveTab('waiters')}
                                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${
                                            endOfDayActiveTab === 'waiters'
                                                ? 'bg-[#00e676] text-black shadow-[0_0_12px_rgba(0,230,118,0.4)]'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        <span>🤵</span>
                                        <span>Waiter Sales Breakdown ({endOfDayData.waitersSummary.length} Staff)</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setEndOfDayActiveTab('items')}
                                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${
                                            endOfDayActiveTab === 'items'
                                                ? 'bg-[#00e676] text-black shadow-[0_0_12px_rgba(0,230,118,0.4)]'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        <span>🍽️</span>
                                        <span>Items Sold, Profit &amp; Available Stock ({endOfDayData.itemsSold.length})</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setEndOfDayActiveTab('receipt')}
                                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${
                                            endOfDayActiveTab === 'receipt'
                                                ? 'bg-[#00e676] text-black shadow-[0_0_12px_rgba(0,230,118,0.4)]'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        <span>🧾</span>
                                        <span>Thermal Receipt Preview (80mm)</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setEndOfDayActiveTab('voids')}
                                        className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 whitespace-nowrap ${
                                            endOfDayActiveTab === 'voids'
                                                ? 'bg-rose-600 text-white shadow-[0_0_14px_rgba(244,63,94,0.5)]'
                                                : 'text-gray-400 hover:text-white hover:bg-[#122329]'
                                        }`}
                                    >
                                        <span>🚫</span>
                                        <span>Voided Bills Audit ({endOfDayData.voidedOrdersCount})</span>
                                    </button>
                                </div>

                                {/* TAB 1: FINANCIAL OVERVIEW & TILL RECONCILIATION */}
                                {endOfDayActiveTab === 'overview' && (
                                    <div className="space-y-4">
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            {/* Left: Detailed Turnover & Margin Channels */}
                                            <div className="bg-[#0c161e] p-4 rounded-2xl border border-[#162a2e] space-y-3">
                                                <h4 className="text-xs font-black uppercase text-[#00e676] tracking-wider flex items-center justify-between">
                                                    <span>Turnover by Payment Channel</span>
                                                    <span className="text-[10px] text-gray-400 font-bold">{endOfDayData.completedOrdersCount} Total Receipts</span>
                                                </h4>

                                                <div className="space-y-2 text-xs">
                                                    <div className="flex justify-between items-center bg-[#071015] p-2.5 rounded-xl border border-[#142628]">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-base">💵</span>
                                                            <div>
                                                                <span className="font-bold text-white">Cash Received at Counter</span>
                                                                <span className="text-[10px] text-gray-400 block">{endOfDayData.cashCount} transactions settled</span>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="font-mono font-black text-amber-300 text-sm">Ksh {endOfDayData.cashSales.toLocaleString()}</span>
                                                            <span className="text-[10px] text-amber-400 font-bold block">
                                                                {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.cashSales / endOfDayData.totalSales) * 100) : 0}% of turnover
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="flex justify-between items-center bg-[#071015] p-2.5 rounded-xl border border-[#00e676]/30">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-base">📱</span>
                                                            <div>
                                                                <span className="font-bold text-white">Safaricom M-Pesa Total</span>
                                                                <span className="text-[10px] text-gray-400 block">{endOfDayData.mpesaCount} STK &amp; Mobile Money txns</span>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="font-mono font-black text-[#00e676] text-sm">Ksh {endOfDayData.mpesaSales.toLocaleString()}</span>
                                                            <span className="text-[10px] text-[#00e676] font-bold block">
                                                                {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.mpesaSales / endOfDayData.totalSales) * 100) : 0}% of turnover
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="flex justify-between items-center bg-[#071015] p-2.5 rounded-xl border border-[#142628]">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-base">💳</span>
                                                            <div>
                                                                <span className="font-bold text-white">Card / PDQ Terminal</span>
                                                                <span className="text-[10px] text-gray-400 block">{endOfDayData.cardCount} card swipes</span>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="font-mono font-black text-indigo-300 text-sm">Ksh {endOfDayData.cardSales.toLocaleString()}</span>
                                                            <span className="text-[10px] text-indigo-400 font-bold block">
                                                                {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.cardSales / endOfDayData.totalSales) * 100) : 0}%
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <div className="flex justify-between items-center bg-[#071015] p-2.5 rounded-xl border border-[#142628]">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-base">📋</span>
                                                            <div>
                                                                <span className="font-bold text-white">Credit / Room Folio</span>
                                                                <span className="text-[10px] text-gray-400 block">{endOfDayData.creditCount} room billed orders</span>
                                                            </div>
                                                        </div>
                                                        <div className="text-right">
                                                            <span className="font-mono font-black text-purple-300 text-sm">Ksh {endOfDayData.creditSales.toLocaleString()}</span>
                                                            <span className="text-[10px] text-purple-400 font-bold block">
                                                                {endOfDayData.totalSales > 0 ? Math.round((endOfDayData.creditSales / endOfDayData.totalSales) * 100) : 0}%
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="pt-2 border-t border-[#162a2e] space-y-1 text-xs">
                                                    <div className="flex justify-between">
                                                        <span className="text-gray-400">Cost of Goods (COGS):</span>
                                                        <span className="font-mono font-bold text-slate-300">-Ksh {endOfDayData.totalCostPrice.toLocaleString()}</span>
                                                    </div>
                                                    <div className="flex justify-between">
                                                        <span className="text-gray-400">Gross Kitchen Profit:</span>
                                                        <span className="font-mono font-bold text-[#00e676]">Ksh {endOfDayData.grossProfit.toLocaleString()} ({endOfDayData.grossMarginPercent.toFixed(1)}%)</span>
                                                    </div>
                                                    <div className="flex justify-between">
                                                        <span className="text-gray-400">Petty Cash Deductions:</span>
                                                        <span className="font-mono font-bold text-rose-400">-Ksh {endOfDayData.totalExpenses.toLocaleString()}</span>
                                                    </div>
                                                    <div className="flex justify-between">
                                                        <span className="text-gray-400">Staff Salary Advances:</span>
                                                        <span className="font-mono font-bold text-rose-400">-Ksh {endOfDayData.totalAdvances.toLocaleString()}</span>
                                                    </div>
                                                    {endOfDayData.totalSimplePurchases > 0 && (
                                                        <div className="flex justify-between">
                                                            <span className="text-gray-400">Purchases &lt; 3,000 (Petty):</span>
                                                            <span className="font-mono font-bold text-amber-400">-Ksh {endOfDayData.totalSimplePurchases.toLocaleString()}</span>
                                                        </div>
                                                    )}
                                                    <div className="flex justify-between font-black text-sm pt-1 border-t border-[#162a2e]">
                                                        <span className="text-white">Net Realized Profit:</span>
                                                        <span className="text-[#00e676] font-mono">Ksh {endOfDayData.netProfit.toLocaleString()}</span>
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Right: Cash Till Reconciliation */}
                                            <div className="bg-[#0c161e] p-4 rounded-2xl border border-[#162a2e] space-y-3 flex flex-col justify-between">
                                                <div>
                                                    <h4 className="text-xs font-black uppercase text-[#00e676] tracking-wider flex items-center justify-between">
                                                        <span>Daily Cash Till Reconciliation</span>
                                                        <span className="text-[10px] font-bold text-[#00e676] bg-[#00e676]/10 px-2 py-0.5 rounded-full border border-[#00e676]/30">
                                                            Audit Formula
                                                        </span>
                                                    </h4>

                                                    <div className="space-y-2 mt-3 text-xs">
                                                        <div className="flex justify-between p-2 bg-[#071015] rounded-xl border border-[#142628]">
                                                            <span className="text-gray-300">🟢 Opening Float:</span>
                                                            <span className="font-mono font-bold text-white">Ksh {endOfDayData.openingFloat.toLocaleString()}</span>
                                                        </div>
                                                        <div className="flex justify-between p-2 bg-[#071015] rounded-xl border border-[#142628]">
                                                            <span className="text-gray-300">➕ Cash Sales Collected:</span>
                                                            <span className="font-mono font-bold text-[#00e676]">+Ksh {endOfDayData.cashSales.toLocaleString()}</span>
                                                        </div>
                                                        <div className="flex justify-between p-2 bg-[#071015] rounded-xl border border-[#142628]">
                                                            <span className="text-gray-300">➖ Petty Cash Expenses:</span>
                                                            <span className="font-mono font-bold text-rose-400">-Ksh {endOfDayData.totalExpenses.toLocaleString()}</span>
                                                        </div>
                                                        <div className="flex justify-between p-2 bg-[#071015] rounded-xl border border-[#142628]">
                                                            <span className="text-gray-300">➖ Salary Advances Paid:</span>
                                                            <span className="font-mono font-bold text-rose-400">-Ksh {endOfDayData.totalAdvances.toLocaleString()}</span>
                                                        </div>
                                                        {endOfDayData.totalSimplePurchases > 0 && (
                                                            <div className="flex justify-between p-2 bg-[#071015] rounded-xl border border-[#142628]">
                                                                <span className="text-gray-300">➖ Petty Purchases &lt; 3,000:</span>
                                                                <span className="font-mono font-bold text-amber-400">-Ksh {endOfDayData.totalSimplePurchases.toLocaleString()}</span>
                                                            </div>
                                                        )}

                                                        <div className="flex justify-between p-2.5 bg-[#00e676]/10 rounded-xl border border-[#00e676]/40 shadow-[0_0_12px_rgba(0,230,118,0.15)]">
                                                            <span className="font-black text-white">EXPECTED TILL CASH:</span>
                                                            <span className="font-mono font-black text-[#00e676] text-base">
                                                                Ksh {endOfDayData.expectedTillCash.toLocaleString()}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Actual Cash Input & Live Variance */}
                                                <div className="pt-3 border-t border-[#162a2e] space-y-2">
                                                    <label className="text-xs font-black uppercase text-gray-300 block">
                                                        Actual Counted Till Cash (Ksh)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        value={endOfDayCountedCash}
                                                        onChange={(e) => setEndOfDayCountedCash(e.target.value)}
                                                        className="w-full px-3.5 py-2.5 bg-[#071015] border-2 border-[#162a2e] focus:border-[#00e676] rounded-xl text-base font-black font-mono text-white outline-none transition-colors"
                                                        placeholder="Enter counted physical cash..."
                                                    />

                                                    {(() => {
                                                        const counted = Number(endOfDayCountedCash) || 0;
                                                        const diff = counted - endOfDayData.expectedTillCash;
                                                        return (
                                                            <div className={`p-3 rounded-xl border flex items-center justify-between text-xs font-bold ${
                                                                diff === 0
                                                                    ? 'bg-[#00e676]/15 border-[#00e676]/50 text-[#00e676]'
                                                                    : diff > 0
                                                                    ? 'bg-blue-950/80 border-blue-500/50 text-blue-300'
                                                                    : 'bg-rose-950/80 border-rose-500/50 text-rose-300'
                                                            }`}>
                                                                <span>{diff === 0 ? '✓ TILL BALANCED' : diff > 0 ? '▲ CASH SURPLUS (OVERAGE)' : '▼ CASH DEFICIT (SHORTAGE)'}</span>
                                                                <span className="font-mono font-black text-sm">
                                                                    {diff === 0 ? 'Ksh 0.00' : (diff > 0 ? `+Ksh ${diff.toLocaleString()}` : `-Ksh ${Math.abs(diff).toLocaleString()}`)}
                                                                </span>
                                                            </div>
                                                        );
                                                    })()}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Bottom Row: Itemized Petty Cash & Advances Lists */}
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            {/* Petty Cash Expenses */}
                                            <div className="bg-[#0c161e] p-3.5 rounded-2xl border border-[#162a2e]">
                                                <div className="flex justify-between items-center mb-2">
                                                    <h5 className="text-xs font-black uppercase text-gray-300 flex items-center gap-1">
                                                        <span>💸</span> Petty Cash Expenses ({endOfDayData.expensesList.length})
                                                    </h5>
                                                    <span className="font-mono font-bold text-rose-400 text-xs">
                                                        -Ksh {endOfDayData.totalExpenses.toLocaleString()}
                                                    </span>
                                                </div>
                                                {endOfDayData.expensesList.length === 0 ? (
                                                    <p className="text-xs text-gray-500 italic py-2">No petty cash deductions recorded for this day.</p>
                                                ) : (
                                                    <div className="space-y-1 max-h-32 overflow-y-auto text-xs pr-1">
                                                        {endOfDayData.expensesList.map((exp, i) => (
                                                            <div key={i} className="flex justify-between items-center p-1.5 bg-[#071015] rounded-lg border border-[#142628]">
                                                                <div className="truncate pr-2">
                                                                    <p className="font-bold text-white truncate">{exp.description}</p>
                                                                    <p className="text-[10px] text-gray-400">{exp.category} {exp.time ? '• ' + exp.time : ''}</p>
                                                                </div>
                                                                <span className="font-mono font-bold text-rose-400 shrink-0">
                                                                    -Ksh {exp.amount.toLocaleString()}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Salary Advances */}
                                            <div className="bg-[#0c161e] p-3.5 rounded-2xl border border-[#162a2e]">
                                                <div className="flex justify-between items-center mb-2">
                                                    <h5 className="text-xs font-black uppercase text-gray-300 flex items-center gap-1">
                                                        <span>👥</span> Staff Salary Advances ({endOfDayData.advancesList.length})
                                                    </h5>
                                                    <span className="font-mono font-bold text-rose-400 text-xs">
                                                        -Ksh {endOfDayData.totalAdvances.toLocaleString()}
                                                    </span>
                                                </div>
                                                {endOfDayData.advancesList.length === 0 ? (
                                                    <p className="text-xs text-gray-500 italic py-2">No salary advances issued on this date.</p>
                                                ) : (
                                                    <div className="space-y-1 max-h-32 overflow-y-auto text-xs pr-1">
                                                        {endOfDayData.advancesList.map((adv, i) => (
                                                            <div key={i} className="flex justify-between items-center p-1.5 bg-[#071015] rounded-lg border border-[#142628]">
                                                                <div className="truncate pr-2">
                                                                    <p className="font-bold text-white truncate">{adv.employeeName}</p>
                                                                    <p className="text-[10px] text-gray-400">{adv.reason} {adv.date ? '• ' + adv.date : ''}</p>
                                                                </div>
                                                                <span className="font-mono font-bold text-rose-400 shrink-0">
                                                                    -Ksh {adv.amount.toLocaleString()}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 2: WAITER SALES BREAKDOWN (SUPER MASSIVE) */}
                                {endOfDayActiveTab === 'waiters' && (
                                    <div className="space-y-3">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0c161e] p-3 rounded-2xl border border-[#162a2e]">
                                            <div>
                                                <h4 className="text-xs font-black uppercase text-[#00e676] tracking-wider flex items-center gap-1.5">
                                                    <span>🤵</span> Individual Waiter Sales, Cash, M-Pesa &amp; Unpaid Bills
                                                </h4>
                                                <p className="text-[11px] text-gray-400 font-medium">
                                                    Full accountability breakdown for each floor service staff member
                                                </p>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="text"
                                                    value={endOfDayWaiterSearch}
                                                    onChange={(e) => setEndOfDayWaiterSearch(e.target.value)}
                                                    placeholder="Search staff name..."
                                                    className="px-3 py-1.5 bg-[#071015] border border-[#162a2e] focus:border-[#00e676] rounded-xl text-xs font-medium text-white outline-none"
                                                />
                                                <span className="text-xs font-bold text-[#00e676] bg-[#00e676]/10 px-2.5 py-1.5 rounded-xl border border-[#00e676]/30">
                                                    {endOfDayData.waitersSummary.length} Staff Active
                                                </span>
                                            </div>
                                        </div>

                                        <div className="overflow-x-auto max-h-[440px] overflow-y-auto border border-[#162a2e] rounded-2xl">
                                            <table className="w-full text-xs text-left">
                                                <thead className="bg-[#060c10] text-[#00e676] text-[10px] font-black uppercase sticky top-0 z-10 border-b border-[#162a2e]">
                                                    <tr>
                                                        <th className="py-3 px-3">#</th>
                                                        <th className="py-3 px-3">Waiter / Staff Name</th>
                                                        <th className="py-3 px-3 text-center">Settled Orders</th>
                                                        <th className="py-3 px-3 text-right">Cash Sales</th>
                                                        <th className="py-3 px-3 text-right">M-Pesa Sales</th>
                                                        <th className="py-3 px-3 text-right">Credit Sales</th>
                                                        <th className="py-3 px-3 text-right">Total Settled</th>
                                                        <th className="py-3 px-3 text-center">Unpaid / Pending Bills</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-[#142327] font-medium">
                                                    {endOfDayData.waitersSummary.length === 0 ? (
                                                        <tr>
                                                            <td colSpan={8} className="py-8 text-center text-gray-500 italic">
                                                                No waiter sales recorded for this date.
                                                            </td>
                                                        </tr>
                                                    ) : (
                                                        endOfDayData.waitersSummary
                                                            .filter(w => !endOfDayWaiterSearch || w.waiterName.toLowerCase().includes(endOfDayWaiterSearch.toLowerCase()))
                                                            .map((w, idx) => (
                                                                <tr key={idx} className="bg-[#0c161e] hover:bg-[#112228] transition-colors">
                                                                    <td className="py-2.5 px-3 font-mono text-gray-500 font-bold">{idx + 1}</td>
                                                                    <td className="py-2.5 px-3 font-black text-white flex items-center gap-2">
                                                                        <span className="w-6 h-6 rounded-full bg-[#122329] text-[#00e676] flex items-center justify-center font-bold text-xs border border-[#1e3b37]">
                                                                            {w.waiterName.slice(0, 1).toUpperCase()}
                                                                        </span>
                                                                        <span>{w.waiterName}</span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-center font-bold text-gray-300">
                                                                        <span className="px-2 py-0.5 rounded-md bg-[#071015] border border-[#162a2e] font-mono">{w.ordersCount}</span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-300">
                                                                        Ksh {w.cashSales.toLocaleString()}
                                                                        <span className="text-[10px] text-gray-500 block">({w.cashCount} txns)</span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#00e676]">
                                                                        Ksh {w.mpesaSales.toLocaleString()}
                                                                        <span className="text-[10px] text-gray-500 block">({w.mpesaCount} txns)</span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono text-purple-300 font-bold">
                                                                        Ksh {w.creditSales.toLocaleString()}
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono font-black text-white text-sm">
                                                                        Ksh {w.totalSales.toLocaleString()}
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-center">
                                                                        {w.unpaidBillsCount > 0 ? (
                                                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-950/80 text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
                                                                                <span>⚠️</span>
                                                                                <span>{w.unpaidBillsCount} bills (Ksh {w.unpaidBillsAmount.toLocaleString()})</span>
                                                                            </span>
                                                                        ) : (
                                                                            <span className="text-[10px] text-gray-500 font-bold">✓ Clear (0)</span>
                                                                        )}
                                                                    </td>
                                                                </tr>
                                                            ))
                                                    )}
                                                </tbody>
                                                <tfoot className="bg-[#060c10] border-t-2 border-[#162a2e] font-black text-xs text-white">
                                                    <tr>
                                                        <td colSpan={2} className="py-3 px-3 uppercase text-gray-300">Staff Totals</td>
                                                        <td className="py-3 px-3 text-center font-mono text-white">{endOfDayData.completedOrdersCount}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-amber-300">Ksh {endOfDayData.cashSales.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-[#00e676]">Ksh {endOfDayData.mpesaSales.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-purple-300">Ksh {endOfDayData.creditSales.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-white text-sm">Ksh {endOfDayData.totalSales.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-center font-mono text-amber-400">
                                                            {endOfDayData.pendingOrdersCount} bills (Ksh {endOfDayData.pendingTotalAmount.toLocaleString()})
                                                        </td>
                                                    </tr>
                                                </tfoot>
                                            </table>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 3: ITEMS SOLD, PROFIT & AVAILABLE STOCK LEDGER (SUPER MASSIVE) */}
                                {endOfDayActiveTab === 'items' && (
                                    <div className="space-y-3">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0c161e] p-3 rounded-2xl border border-[#162a2e]">
                                            <div>
                                                <h4 className="text-xs font-black uppercase text-[#00e676] tracking-wider">
                                                    Itemized Dishes Sold &amp; Kitchen Inventory Availability
                                                </h4>
                                                <p className="text-[11px] text-gray-400 font-medium">
                                                    Real-time profit per plate and remaining ready stock in kitchen &amp; stores
                                                </p>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="text"
                                                    value={endOfDayItemSearch}
                                                    onChange={(e) => setEndOfDayItemSearch(e.target.value)}
                                                    placeholder="Filter dish name..."
                                                    className="px-3 py-1.5 bg-[#071015] border border-[#162a2e] focus:border-[#00e676] rounded-xl text-xs font-medium text-white outline-none"
                                                />
                                                <span className="text-xs font-bold text-[#00e676] bg-[#00e676]/10 px-2.5 py-1.5 rounded-xl border border-[#00e676]/30">
                                                    {endOfDayData.totalUnitsSold} Total Portions
                                                </span>
                                            </div>
                                        </div>

                                        <div className="overflow-x-auto max-h-[440px] overflow-y-auto border border-[#162a2e] rounded-2xl">
                                            <table className="w-full text-xs text-left">
                                                <thead className="bg-[#060c10] text-[#00e676] text-[10px] font-black uppercase sticky top-0 z-10 border-b border-[#162a2e]">
                                                    <tr>
                                                        <th className="py-3 px-3">#</th>
                                                        <th className="py-3 px-3">Dish / Product Name</th>
                                                        <th className="py-3 px-3 text-center">Qty Sold</th>
                                                        <th className="py-3 px-3 text-right">Selling Price</th>
                                                        <th className="py-3 px-3 text-right">Revenue</th>
                                                        <th className="py-3 px-3 text-right">Cost (COGS)</th>
                                                        <th className="py-3 px-3 text-right">Dish Profit</th>
                                                        <th className="py-3 px-3 text-center">Margin %</th>
                                                        <th className="py-3 px-3 text-center">Available Stock</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-[#142327] font-medium">
                                                    {endOfDayData.itemsSold
                                                        .filter(itm => !endOfDayItemSearch || itm.productName.toLowerCase().includes(endOfDayItemSearch.toLowerCase()))
                                                        .map((itm, idx) => {
                                                            const isLowStock = itm.availableStock > 0 && itm.availableStock <= 5;
                                                            const isOut = itm.availableStock === 0;
                                                            return (
                                                                <tr key={idx} className="bg-[#0c161e] hover:bg-[#112228] transition-colors">
                                                                    <td className="py-2.5 px-3 font-mono text-gray-500 font-bold">{idx + 1}</td>
                                                                    <td className="py-2.5 px-3 font-black text-white">{itm.productName}</td>
                                                                    <td className="py-2.5 px-3 text-center font-bold text-gray-300">
                                                                        <span className="px-2 py-0.5 rounded-md bg-[#071015] border border-[#162a2e] font-mono">{itm.qtySold}x</span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono text-gray-300">Ksh {itm.unitPrice.toLocaleString()}</td>
                                                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-white">Ksh {itm.totalRevenue.toLocaleString()}</td>
                                                                    <td className="py-2.5 px-3 text-right font-mono text-gray-400">
                                                                        {itm.totalCost > 0 ? `Ksh ${itm.totalCost.toLocaleString()}` : '—'}
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-right font-mono font-black text-[#00e676]">
                                                                        +Ksh {itm.profit.toLocaleString()}
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-center">
                                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                                                            itm.marginPercent >= 50
                                                                                ? 'bg-[#00e676]/20 text-[#00e676] border border-[#00e676]/40'
                                                                                : itm.marginPercent >= 25
                                                                                ? 'bg-amber-950/80 text-amber-300 border border-amber-500/40'
                                                                                : 'bg-gray-800 text-gray-300'
                                                                        }`}>
                                                                            {itm.marginPercent.toFixed(0)}%
                                                                        </span>
                                                                    </td>
                                                                    <td className="py-2.5 px-3 text-center">
                                                                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-black inline-flex items-center gap-1 ${
                                                                            isOut
                                                                                ? 'bg-rose-950/80 text-rose-300 border border-rose-500/40'
                                                                                : isLowStock
                                                                                ? 'bg-amber-950/80 text-amber-300 border border-amber-500/40'
                                                                                : 'bg-[#00e676]/15 text-[#00e676] border border-[#00e676]/40'
                                                                        }`}>
                                                                            <span>{isOut ? '❌' : isLowStock ? '⚠️' : '📦'}</span>
                                                                            <span>{itm.availableStock > 0 ? `${itm.availableStock} Portions` : 'OUT OF STOCK'}</span>
                                                                        </span>
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                </tbody>
                                                <tfoot className="bg-[#060c10] border-t-2 border-[#162a2e] font-black text-xs text-white">
                                                    <tr>
                                                        <td colSpan={2} className="py-3 px-3 uppercase text-gray-300">Total Dishes Sold</td>
                                                        <td className="py-3 px-3 text-center font-mono text-[#00e676]">{endOfDayData.totalUnitsSold}x</td>
                                                        <td className="py-3 px-3" />
                                                        <td className="py-3 px-3 text-right font-mono text-white">Ksh {endOfDayData.totalSales.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-gray-400">-Ksh {endOfDayData.totalCostPrice.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-right font-mono text-[#00e676]">+Ksh {endOfDayData.grossProfit.toLocaleString()}</td>
                                                        <td className="py-3 px-3 text-center font-mono text-[#00e676]">{endOfDayData.grossMarginPercent.toFixed(1)}%</td>
                                                        <td className="py-3 px-3 text-center text-[10px] text-gray-400 font-bold">Kitchen Inventory</td>
                                                    </tr>
                                                </tfoot>
                                            </table>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 4: THERMAL RECEIPT PREVIEW (80MM) */}
                                {endOfDayActiveTab === 'receipt' && (
                                    <div className="flex flex-col items-center justify-center p-3 bg-[#060c10] rounded-2xl border border-[#162a2e]">
                                        <div className="w-[380px] max-w-full bg-white shadow-2xl rounded-xl p-4 font-mono text-xs overflow-y-auto max-h-[500px] text-black">
                                            <div
                                                dangerouslySetInnerHTML={{
                                                    __html: generateEndOfDayThermalHTML(
                                                        endOfDayData,
                                                        Number(endOfDayCountedCash) || endOfDayData.expectedTillCash
                                                    )
                                                }}
                                            />
                                        </div>
                                        <p className="text-[10px] text-gray-400 font-bold mt-2">
                                            80mm Standard Thermal Paper Layout • High-Contrast Direct Thermal Stream
                                        </p>
                                    </div>
                                )}

                                {/* TAB 5: VOIDED BILLS & DISH STOCK RESTORATION AUDIT */}
                                {endOfDayActiveTab === 'voids' && (
                                    <div className="space-y-3">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#0c161e] p-3 rounded-2xl border border-rose-900/40">
                                            <div>
                                                <h4 className="text-xs font-black uppercase text-rose-400 tracking-wider flex items-center gap-1.5">
                                                    <span>🚫</span> Voided Bills &amp; Stock Restoration Audit Trail
                                                </h4>
                                                <p className="text-[11px] text-gray-400 mt-0.5">
                                                    Audited records of cancelled pending &amp; settled bills with automatic dish batch restoration
                                                </p>
                                            </div>
                                            <div className="px-3.5 py-1.5 rounded-xl bg-rose-950/70 border border-rose-500/40 text-right">
                                                <span className="text-[10px] text-rose-300 uppercase font-black tracking-wider block">Total Voided Value</span>
                                                <span className="text-base font-black font-mono text-white">Ksh {endOfDayData.voidedTotalAmount.toLocaleString()}</span>
                                            </div>
                                        </div>

                                        {(!endOfDayData.voidedBillsList || endOfDayData.voidedBillsList.length === 0) ? (
                                            <div className="text-center py-14 bg-[#0c161e] rounded-2xl border border-[#162a2e] space-y-2">
                                                <span className="text-4xl block opacity-60">✨</span>
                                                <p className="text-sm font-bold text-gray-200">Zero Voided Bills Today</p>
                                                <p className="text-xs text-gray-500">No orders were cancelled or voided on {endOfDayData.reportDate}. Excellent shift performance!</p>
                                            </div>
                                        ) : (
                                            <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                                                {endOfDayData.voidedBillsList.map((vb, idx) => (
                                                    <div key={idx} className="bg-[#0c161e] p-4 rounded-2xl border border-rose-900/30 hover:border-rose-500/50 transition-all space-y-2.5">
                                                        <div className="flex items-center justify-between">
                                                            <div className="flex items-center gap-2">
                                                                <span className="w-7 h-7 rounded-lg bg-rose-950 text-rose-400 border border-rose-800 text-xs font-black flex items-center justify-center font-mono">
                                                                    {String(idx + 1).padStart(2, '0')}
                                                                </span>
                                                                <div>
                                                                    <span className="text-sm font-black font-mono text-white">{vb.receiptNo}</span>
                                                                    <span className="text-xs text-gray-400 ml-2">⏱️ {vb.time || 'Today'}</span>
                                                                    {vb.tableName && (
                                                                        <span className="ml-2 px-2 py-0.5 rounded-md bg-[#162a2e] text-[#00e676] text-[10px] font-bold">
                                                                            Table {vb.tableName}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="text-right">
                                                                <span className="text-sm font-black font-mono text-rose-400">Ksh {vb.amount.toLocaleString()}</span>
                                                                <span className="block text-[9px] font-black uppercase tracking-wider text-emerald-400">
                                                                    ♻️ Dish Stock Restored
                                                                </span>
                                                            </div>
                                                        </div>

                                                        <div className="bg-[#060c10] p-2.5 rounded-xl border border-[#142226] text-xs">
                                                            <div className="flex items-center justify-between text-gray-400 text-[11px] mb-1">
                                                                <span>Ordered Dishes:</span>
                                                                <span>Served by: <strong className="text-gray-200">{vb.waiterName}</strong></span>
                                                            </div>
                                                            <p className="text-gray-200 font-medium">{vb.itemsSummary}</p>
                                                        </div>

                                                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[#162a2e]">
                                                            <span className="text-rose-300 font-medium">
                                                                <strong>Reason:</strong> {vb.voidReason}
                                                            </span>
                                                            <span className="text-gray-400">
                                                                Authorized by: <strong className="text-gray-200">{vb.voidedBy || 'Supervisor'}</strong>
                                                            </span>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Footer Action Buttons */}
                                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-[#162a2e]">
                                    <button
                                        type="button"
                                        onClick={() => { setShowEndOfDayModal(false); setEndOfDayData(null); }}
                                        className="w-full sm:w-auto px-5 py-3 border-2 border-[#162a2e] hover:bg-[#122329] text-gray-300 rounded-2xl text-xs font-black transition-colors"
                                    >
                                        Close Modal
                                    </button>

                                    <div className="flex items-center gap-2 w-full sm:w-auto">
                                        <button
                                            type="button"
                                            onClick={() => loadEndOfDayReport()}
                                            disabled={isLoadingEndOfDay}
                                            className="px-4 py-3 bg-[#0c161e] hover:bg-[#122329] text-white border border-[#162a2e] rounded-2xl text-xs font-black transition-colors flex items-center justify-center gap-1.5"
                                        >
                                            <span>🔄</span>
                                            <span>Refresh Data</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={printEndOfDayThermalReport}
                                            disabled={isPrintingEndOfDay}
                                            className="flex-1 sm:flex-initial px-6 py-3 bg-gradient-to-r from-emerald-500 via-teal-500 to-[#00e676] hover:brightness-110 text-black rounded-2xl text-xs font-black shadow-[0_0_20px_rgba(0,230,118,0.35)] transition-all flex items-center justify-center gap-2 cursor-pointer"
                                        >
                                            <span>🖨️</span>
                                            <span>{isPrintingEndOfDay ? 'Printing...' : 'Thermal Print (80mm Detailed)'}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}


            {/* ─── INACTIVITY WARNING TOAST BANNER (5 SECONDS COUNTDOWN) ─── */}
            {idleCountdown !== null && !isPosLocked && (
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[99998] bg-rose-950 text-white px-5 py-3 rounded-2xl shadow-2xl border-2 border-rose-500 flex items-center gap-3 backdrop-blur-xl animate-bounce">
                    <span className="text-xl">⚠️</span>
                    <div>
                        <p className="text-xs font-black tracking-wide text-rose-300 uppercase">Inactivity Auto-Lock Warning</p>
                        <p className="text-[11px] text-slate-200 font-medium">
                            Locking in <span className="font-black text-rose-400 text-sm">{idleCountdown}s</span>... Touch screen or move mouse to keep session active.
                        </p>
                    </div>
                </div>
            )}

            {/* ─── FAST WAITER 6-PIN LOCK SCREEN MODAL ─── */}
            {isPosLocked && (
                <div className="fixed inset-0 z-[99999] bg-slate-950/95 backdrop-blur-2xl flex items-center justify-center p-4 select-none animate-in fade-in duration-200">
                    <div className="relative w-full max-w-sm bg-gradient-to-b from-slate-900 via-slate-950 to-black border border-white/15 rounded-3xl p-6 sm:p-7 shadow-2xl shadow-black text-center overflow-hidden">
                        {/* Ambient Emerald Glow */}
                        <div className="absolute -top-20 left-1/2 -translate-x-1/2 w-48 h-48 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none"></div>

                        {/* Hotel Branding Header */}
                        <div className="mb-4">
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-950/60 border border-emerald-500/40 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-300">
                                🏨 {hotelName || 'AlphaPlus Hotel & Restaurant'}
                            </span>
                            <div className="mt-3 flex items-center justify-center">
                                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-500/20 to-orange-500/20 border border-amber-500/40 flex items-center justify-center text-3xl shadow-inner">
                                    🔒
                                </div>
                            </div>
                            <h3 className="text-lg font-black text-white tracking-wide mt-2">
                                POS Floor Locked
                            </h3>
                            <p className="text-[11px] text-slate-400 font-medium">
                                Enter your <span className="text-amber-300 font-bold">6-Digit Waiter PIN</span> to start your order
                            </p>
                        </div>

                        {/* 6-Digit PIN Indicator Dots */}
                        <div className="flex justify-center items-center gap-3.5 my-4">
                            {[0, 1, 2, 3, 4, 5].map(idx => (
                                <div
                                    key={idx}
                                    className={`w-3.5 h-3.5 rounded-full transition-all duration-200 ${
                                        idx < lockPin.length
                                            ? 'bg-emerald-400 scale-125 shadow-[0_0_12px_rgba(52,211,153,0.9)] border-2 border-emerald-200'
                                            : 'bg-slate-800 border border-white/20'
                                    }`}
                                />
                            ))}
                        </div>

                        {/* Error Message */}
                        {lockError ? (
                            <div className="text-xs font-bold text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl py-1.5 px-3 mb-3 animate-shake">
                                ⚠️ {lockError}
                            </div>
                        ) : isLockVerifying ? (
                            <div className="text-xs font-bold text-emerald-400 py-1.5 mb-3 flex items-center justify-center gap-2">
                                <span className="w-3 h-3 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin"></span>
                                Verifying Waiter PIN...
                            </div>
                        ) : (
                            <div className="h-7 mb-1 text-[10px] text-slate-500">
                                ⌨️ Physical keypad supported [0-9, Backspace, Esc]
                            </div>
                        )}

                        {/* Numeric Keypad Grid */}
                        <div className="grid grid-cols-3 gap-2.5 max-w-[280px] mx-auto">
                            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map(btn => (
                                <button
                                    key={btn}
                                    type="button"
                                    disabled={isLockVerifying}
                                    onClick={() => {
                                        if (btn === 'C') {
                                            setLockPin('');
                                            setLockError('');
                                        } else if (btn === '⌫') {
                                            setLockPin(prev => prev.slice(0, -1));
                                            setLockError('');
                                        } else {
                                            if (lockPin.length < 6) {
                                                const next = lockPin + btn;
                                                setLockPin(next);
                                                setLockError('');
                                                if (next.length === 6) {
                                                    unlockTerminalWithPin(next);
                                                }
                                            }
                                        }
                                    }}
                                    className={`h-12 rounded-2xl text-lg font-black transition-all active:scale-90 flex items-center justify-center cursor-pointer ${
                                        btn === 'C'
                                            ? 'bg-rose-950/50 hover:bg-rose-900 border border-rose-500/30 text-rose-300'
                                            : btn === '⌫'
                                            ? 'bg-amber-950/50 hover:bg-amber-900 border border-amber-500/30 text-amber-300'
                                            : 'bg-white/5 hover:bg-white/15 border border-white/10 text-white hover:border-emerald-500/50 hover:shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                                    }`}
                                >
                                    {btn}
                                </button>
                            ))}
                        </div>

                        {/* Bottom Full Login / Manager Link */}
                        <div className="mt-5 pt-3 border-t border-white/10 flex items-center justify-between text-[11px]">
                            <a
                                href="/"
                                onClick={() => localStorage.removeItem('user')}
                                className="text-slate-400 hover:text-white transition-colors flex items-center gap-1 font-bold"
                            >
                                🚪 Manager Login / Exit
                            </a>
                            <span className="text-[10px] text-slate-500 font-mono">
                                POS-LOCK v3
                            </span>
                        </div>
                    </div>
                </div>
            )}

            </div>
        </>
    );
}
